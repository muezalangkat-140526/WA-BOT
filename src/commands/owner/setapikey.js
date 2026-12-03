import OpenAI from 'openai';
import { config, saveAIConfig, PROVIDER_BASE_URLS, PROVIDER_DEFAULT_MODELS } from '../../config.js';
import { reloadAIClient } from '../../ai.js';

/**
 * Mengambil saran daftar model aktif dari provider jika model yang diminta 404
 */
async function fetchSuggestedModels(testClient, limit = 8) {
  try {
    const res = await testClient.models.list();
    const list = (res?.data || [])
      .map((m) => m.id)
      .filter((id) => id && !/whisper|tts|embedding|guard|moderation|audio/i.test(id))
      .slice(0, limit);
    return list;
  } catch {
    return [];
  }
}

export default {
  name: 'setapikey',
  aliases: ['setkey'],
  category: 'Owner',
  description: 'Mengatur penyedia (provider) dan API key AI secara permanen dengan validasi otomatis',
  usage: '.setapikey <provider> <api_key> [model]',
  isOwnerOnly: true,
  async execute({ sock, remoteJid, msg, isGroup, args, p, safeReply, sentByBotIds, startTyping }) {
    // 1. KEAMANAN TINGKAT TINGGI: Larang keras eksekusi di dalam grup
    if (isGroup) {
      try {
        await sock.sendMessage(remoteJid, { delete: msg.key });
      } catch {}
      await safeReply(
        sock,
        remoteJid,
        '🛑 *PERINGATAN KEAMANAN:*\nPerintah *.setapikey* TIDAK DIIZINKAN di dalam grup demi mencegah kebocoran API Key. Silakan kirimkan perintah ini melalui obrolan pribadi (PC) ke bot.',
        null,
        sentByBotIds
      );
      return;
    }

    if (!args) {
      const validList = Object.keys(PROVIDER_BASE_URLS).join(', ');
      await safeReply(
        sock,
        remoteJid,
        `ℹ️ *Format Perintah:*\n*${p}setapikey <provider> <api_key> [model]*\n\n` +
          `• *Contoh Groq:*\n*${p}setapikey groq gsk_xxxx openai/gpt-oss-120b*\n` +
          `• *Contoh OpenRouter:*\n*${p}setapikey openrouter sk-or-v1-xxxx openrouter/free*\n` +
          `• *Contoh NVIDIA NIM:*\n*${p}setapikey nvidia nvapi-xxxx meta/llama-3.3-70b-instruct*\n` +
          `• *Contoh GutsAI:*\n*${p}setapikey gutsai your_key nemotron-3.5-lightning*\n` +
          `• *Contoh Gemini:*\n*${p}setapikey gemini AIzaSy_xxxx gemini-2.5-flash*\n\n` +
          `_Provider didukung: ${validList}, custom_`,
        msg,
        sentByBotIds
      );
      return;
    }

    const parts = args.trim().split(/\s+/);
    const providerInput = parts[0].toLowerCase();
    const apiKeyInput = parts[1];
    const modelInput = parts.slice(2).join(' ') || null;

    if (!apiKeyInput) {
      await safeReply(
        sock,
        remoteJid,
        `⚠️ API Key belum dimasukkan.\nGunakan format: *${p}setapikey <provider> <api_key> [model]*`,
        null,
        sentByBotIds
      );
      return;
    }

    const validProviders = [...Object.keys(PROVIDER_BASE_URLS), 'custom'];
    if (!validProviders.includes(providerInput)) {
      await safeReply(
        sock,
        remoteJid,
        `⚠️ Provider *'${providerInput}'* tidak dikenal.\nPilih salah satu dari: ${validProviders.join(', ')}`,
        null,
        sentByBotIds
      );
      return;
    }

    // Tolak placeholder umum secara cepat sebelum menyentuh jaringan
    if (/^(your_api_key_here|gsk_api_key_anda|api_key_anda|sk-xxxx|gsk_xxxx|nvapi-xxxx)$/i.test(apiKeyInput)) {
      await safeReply(
        sock,
        remoteJid,
        '⚠️ Itu masih berupa teks contoh (*placeholder*), bukan API Key asli. Silakan salin API Key asli dari dashboard provider Anda. Konfigurasi lama tetap dipertahankan.',
        null,
        sentByBotIds
      );
      return;
    }

    const targetBaseURL = PROVIDER_BASE_URLS[providerInput] || config.ai.baseURL;
    const targetModel = modelInput || PROVIDER_DEFAULT_MODELS[providerInput] || config.ai.model;

    const stopTyping = startTyping ? startTyping(sock, remoteJid) : async () => {};

    try {
      // 2. VALIDASI OTOMATIS: Tes API Key & Model langsung ke server provider sebelum menimpa .env
      const testClient = new OpenAI({
        apiKey: apiKeyInput,
        baseURL: targetBaseURL,
        timeout: 15000,
        maxRetries: 0,
      });

      try {
        await testClient.chat.completions.create({
          model: targetModel,
          messages: [{ role: 'user', content: 'Hi' }],
          max_tokens: 5,
        });
      } catch (verifyErr) {
        const status = verifyErr?.status;
        let reason = verifyErr?.message || 'Koneksi ke server provider gagal.';

        if (status === 401 || status === 403) {
          reason = 'API Key tidak valid, salah ketik, atau belum memiliki izin akses.';
        } else if (status === 404) {
          const suggestions = await fetchSuggestedModels(testClient, 8);
          reason = `Model *'${targetModel}'* tidak ditemukan atau sudah dipensiunkan pada provider *${providerInput.toUpperCase()}*.`;
          if (suggestions.length > 0) {
            reason += `\n\n📋 *Model aktif yang tersedia di akun Anda:*\n` + suggestions.map((m) => `• \`${m}\``).join('\n');
          }
        } else if (status === 429) {
          reason = 'Rate limit / kuota API Key sudah habis atau akun belum memiliki saldo/limit aktif.';
        }

        // PENTING: Kirim quotedMsg = null agar pesan asli berisi API Key TIDAK dikutip ulang di layar
        await safeReply(
          sock,
          remoteJid,
          `❌ *Validasi API Key Gagal!*\n\n` +
            `• *Provider:* ${providerInput.toUpperCase()}\n` +
            `• *Model Diuji:* \`${targetModel}\`\n` +
            `• *Alasan:* ${reason}\n\n` +
            `🛡️ _Konfigurasi AI lama Anda tetap dipertahankan (tidak ditimpa) agar bot tidak mati._`,
          null,
          sentByBotIds
        );
        return;
      }

      // 3. Simpan ke memori dan file .env hanya setelah verifikasi lulus 100%
      const updated = saveAIConfig({
        provider: providerInput,
        apiKey: apiKeyInput,
        model: targetModel,
        baseURL: targetBaseURL,
      });

      // Muat ulang client OpenAI di memori
      reloadAIClient();

      const maskedKey =
        apiKeyInput.length > 8
          ? `${apiKeyInput.slice(0, 4)}••••••••${apiKeyInput.slice(-4)}`
          : '••••••••';

      let successText = `✅ *Konfigurasi AI Terverifikasi & Berhasil Diperbarui!*\n\n`;
      successText += `• *Provider:* ${updated.provider.toUpperCase()}\n`;
      successText += `• *API Key:* \`${maskedKey}\`\n`;
      successText += `• *Base URL:* \`${updated.baseURL}\`\n`;
      successText += `• *Model Aktif:* \`${updated.model}\`\n\n`;
      successText += `_Tes koneksi sukses. Pengaturan telah disimpan permanen ke .env._\n`;
      successText += `🔒 _Tips keamanan: Anda boleh menghapus pesan perintah di atas agar API Key tidak tersimpan di riwayat chat._`;

      // PENTING: Kirim quotedMsg = null agar API Key tidak pernah tampil di kotak kutipan balasan
      await safeReply(sock, remoteJid, successText, null, sentByBotIds);
    } catch (err) {
      await safeReply(
        sock,
        remoteJid,
        `❌ Gagal memperbarui API key: ${err?.message || err}`,
        null,
        sentByBotIds
      );
    } finally {
      await stopTyping();
    }
  },
};
