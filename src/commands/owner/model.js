import OpenAI from 'openai';
import { config, saveAIConfig } from '../../config.js';
import { getAIStatus, switchModel } from '../../ai.js';

async function fetchSuggestedModels(testClient, limit = 8) {
  try {
    const res = await testClient.models.list();
    return (res?.data || [])
      .map((m) => m.id)
      .filter((id) => id && !/whisper|tts|embedding|guard|moderation|audio/i.test(id))
      .slice(0, limit);
  } catch {
    return [];
  }
}

export default {
  name: 'model',
  category: 'Owner',
  description: 'Mengecek atau mengganti model AI secara permanen dengan validasi otomatis',
  usage: '.model openai/gpt-oss-120b',
  isOwnerOnly: true,
  async execute({ sock, remoteJid, msg, args, p, safeReply, sentByBotIds, startTyping }) {
    if (!args) {
      const aiStatus = getAIStatus();
      await safeReply(
        sock,
        remoteJid,
        `ℹ️ Model AI saat ini: *${aiStatus.model}* (Provider: ${aiStatus.provider.toUpperCase()})\n\nUbah model via:\n*${p}model <nama_model>*`,
        msg,
        sentByBotIds
      );
      return;
    }

    const candidateModel = args.trim();
    const stopTyping = startTyping ? startTyping(sock, remoteJid) : async () => {};

    try {
      const testClient = new OpenAI({
        apiKey: config.ai.apiKey || 'ollama-no-key',
        baseURL: config.ai.baseURL,
        timeout: 15000,
        maxRetries: 0,
      });

      try {
        await testClient.chat.completions.create({
          model: candidateModel,
          messages: [{ role: 'user', content: 'Hi' }],
          max_tokens: 5,
        });
      } catch (verifyErr) {
        const status = verifyErr?.status;
        let reason = verifyErr?.message || 'Gagal menghubungi server AI.';

        if (status === 404) {
          const suggestions = await fetchSuggestedModels(testClient, 8);
          reason = `Model *'${candidateModel}'* tidak tersedia pada provider *${config.ai.provider.toUpperCase()}*.`;
          if (suggestions.length > 0) {
            reason += `\n\n📋 *Model aktif yang tersedia:*\n` + suggestions.map((m) => `• \`${m}\``).join('\n');
          }
        } else if (status === 401 || status === 403) {
          reason = 'API Key saat ini tidak valid atau ditolak oleh provider.';
        } else if (status === 429) {
          reason = 'Rate limit / kuota tercapai saat pengujian model.';
        }

        await safeReply(
          sock,
          remoteJid,
          `❌ *Gagal Mengganti Model!*\n\n${reason}\n\n🛡️ _Model lama (*${getAIStatus().model}*) tetap dipertahankan._`,
          msg,
          sentByBotIds
        );
        return;
      }

      const updated = switchModel(candidateModel);
      saveAIConfig({ model: updated });
      await safeReply(
        sock,
        remoteJid,
        `✅ Model AI terverifikasi dan diubah permanen ke: *${updated}* (Provider: ${config.ai.provider.toUpperCase()})`,
        msg,
        sentByBotIds
      );
    } finally {
      await stopTyping();
    }
  },
};
