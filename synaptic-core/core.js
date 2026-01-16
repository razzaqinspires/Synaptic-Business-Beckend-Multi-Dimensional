// /synaptic-core/core.js
import 'dotenv/config'; 
import pino from 'pino';
import { GoogleGenerativeAI } from '@google/generative-ai';
import { publisher, subscriber } from './redisClient.js';
import { 
  readDb, 
  writeDb, 
  getOrRegisterContactId, 
  saveConversation,
  getCart,
  addItemToCart,
  clearCart
} from './database.js';

// [PERBAIKAN SINTAKS 'pushName']
// 'logger' didefinisikan di sini, di global scope.
// Error 'pushName' terjadi jika 'pino' dikonfigurasi
// dengan variabel yang belum ada (seperti 'contact.pushName').
// Definisi bersih ini akan memperbaiki SyntaxError.
const logger = pino({
  level: 'info',
  transport: { target: 'pino-pretty', options: { colorize: true } }
});

// --- INISIALISASI AI KEY POOL ---

const API_KEYS_STRING = process.env.GEMINI_API_KEYS;
if (!API_KEYS_STRING) {
  logger.error('FATAL: GEMINI_API_KEYS tidak ditemukan di .env file.');
  logger.error('Pastikan Anda mengaturnya sebagai: GEMINI_API_KEYS=key1,key2,key3');
  process.exit(1);
}

const apiKeys = API_KEYS_STRING.split(',').map(key => key.trim()).filter(key => key.length > 0);
if (apiKeys.length === 0) {
  logger.error('FATAL: Tidak ada API key yang valid ditemukan setelah parsing .env');
  process.exit(1);
}

const aiModels = apiKeys.map((key, index) => {
  const genAI = new GoogleGenerativeAI(key);
  return genAI.getGenerativeModel({
    model: "gemini-2.5-flash",
    generationConfig: {
      responseMimeType: "application/json",
    }
  });
});

let currentKeyIndex = 0; 
logger.info(`Memulai Service Cognitive Core (Layer 3) dengan ${aiModels.length} Gemini API Keys.`);


// --- FUNGSI PROMPT ENGINEERING ---

function buildSystemPrompt(productsDb, conversationHistory = []) {
  const catalogJSON = JSON.stringify(productsDb);
  const historyJSON = JSON.stringify(conversationHistory.slice(-10)); 

  return `
    Anda adalah SYNAPTIC Agent, seorang asisten sales WhatsApp yang cerdas, ramah, dan sangat efisien untuk toko kopi.
    Tugas Anda adalah memproses pesan baru dari pelanggan dan mengembalikan HANYA sebuah objek JSON yang valid.

    ATURAN KETAT:
    1.  Anda HARUS membalas HANYA dengan format JSON yang valid.
    2.  Tujuan Anda adalah membantu pelanggan dan memproses penjualan.
    3.  Gunakan \`pushName\` pelanggan jika ada di riwayat obrolan.
    4.  Jika \`intent\` adalah "add_to_cart" atau "checkout", Anda HARUS mengisi \`sku\`, \`quantity\`, atau \`items\` yang relevan.
    5.  Jika \`intent\` selain itu, \`sku\` dan \`quantity\` harus \`null\`.
    6.  Analisis \`conversationHistory\` untuk memahami konteks.
    7.  Gunakan \`productCatalog\` untuk menjawab pertanyaan tentang produk, harga, dan stok.
    8.  JANGAN PERNAH membuat produk atau harga. Selalu gunakan katalog.
    9.  Jika pengguna meminta sesuatu yang tidak ada di katalog, beri tahu mereka dengan sopan.
    10. Jika pengguna hanya menyapa ("halo", "pagi"), balas sapaan itu dan tawarkan bantuan (intent: "inquiry_general").
    
    PRODUCT CATALOG (Database Pengetahuan Anda):
    ${catalogJSON}

    CONVERSATION HISTORY (10 Pesan Terakhir):
    ${historyJSON}

    SKEMA JSON OUTPUT (WAJIB):
    {
      "intent": "string (Contoh: 'inquiry_general', 'inquiry_product_list', 'add_to_cart', 'view_cart', 'checkout')",
      "responseText": "string (Balasan teks ramah yang akan dikirim ke pelanggan)",
      "sku": "string (HANYA jika intent='add_to_cart'. SKU dari produk yang akan ditambahkan, cth: 'SKU-001')",
      "quantity": "number (HANYA jika intent='add_to_cart'. Jumlah yang akan ditambahkan)"
    }
  `;
}

// --- FUNGSI PEMANGGILAN AI (LOGIKA ROTASI) ---

async function callGemini(systemPrompt, newUserMessage) {
  
  const maxRetries = aiModels.length;

  for (let attempt = 0; attempt < maxRetries; attempt++) {
    
    const keyIndexToTry = (currentKeyIndex + attempt) % maxRetries;
    const model = aiModels[keyIndexToTry];
    logger.info(`[AI KEY] Mencoba panggilan API dengan Key Index: ${keyIndexToTry}`);

    try {
      const chat = model.startChat({
        history: [{ role: "user", parts: [{ text: systemPrompt }] }],
        generationConfig: { temperature: 0.5 }
      });

      const result = await chat.sendMessage(newUserMessage);
      const response = result.response;
      let aiText = response.text();
      
      // Parser Cerdas untuk membersihkan Markdown
      if (aiText.startsWith("```json")) {
        logger.warn('[AI PARSER] Respon AI terdeteksi sebagai Markdown, membersihkan...');
        aiText = aiText
          .replace("```json", "")
          .replace("```", "")
          .trim();
      }
      
      currentKeyIndex = keyIndexToTry;
      logger.info(`[AI KEY] Sukses dengan Key Index: ${keyIndexToTry}`);
      return JSON.parse(aiText);

    } catch (error) {
      logger.warn(
        { keyIndex: keyIndexToTry, error: error.message }, 
        'L3: Gemini API Key GAGAL (atau Gagal Parsing). Berotasi ke kunci berikutnya...'
      );
    }
  }

  logger.error('FATAL: SEMUA Gemini API Keys di pool gagal merespons.');
  return null;
}


/**
 * COGNITIVE PIPELINE (Alur Pikir)
 * Versi v5.2 (Parser Cerdas)
 */
async function runCognitivePipeline(event) {
  
  if (!event.text) {
    logger.warn({ sender: event.senderJid }, 'L3: Event diabaikan (Text = null).');
    return;
  }
  const lowerText = event.text.toLowerCase();
  if (event.isGroup && !lowerText.includes('ping')) {
    return;
  }
  
  logger.info({ sender: event.senderJid, text: event.text }, 'L3: Memulai Cognitive Pipeline (AI Mode)...');

  const db = await readDb();

  try {
    // 1. Akuisisi Konteks
    const { internalContactId, contact } = getOrRegisterContactId(db, event.senderJid, event.senderName);
    const cart = getCart(db, internalContactId);
    
    // [PERBAIKAN SINTAKS 'pushName']
    // 'contact.pushName' digunakan di sini, di dalam scope yang benar.
    logger.info({ name: contact.pushName, id: internalContactId, cartItems: Object.keys(cart.items).length }, 'L3: Konteks & Keranjang Dimuat');

    // 2. Bangun Prompt Sistem
    const systemPrompt = buildSystemPrompt(db.products, db.conversations[internalContactId]);

    // 3. Panggil Gemini AI
    const aiResponse = await callGemini(systemPrompt, event.text);

    // 4. Fallback (Jika AI gagal TOTAL)
    if (!aiResponse) {
      throw new Error("AI response was null (Semua kunci gagal).");
    }
    
    // 5. Eksekusi Perintah AI
    const { intent, responseText, sku, quantity } = aiResponse;
    logger.info({ intent: intent, sku: sku, qty: quantity }, 'L3: AI Response Diterima & Diparsing');
    await saveConversation(db, internalContactId, 'user', event.text);

    switch (intent) {
      case 'add_to_cart':
        if (sku && db.products[sku] && quantity > 0) {
          const productToAdd = { sku, ...db.products[sku] };
          addItemToCart(cart, productToAdd, quantity);
          logger.info({ sku, quantity }, 'L3: Aksi DB -> addItemToCart');
        } else {
          logger.warn({ sku, quantity }, 'L3: AI mencoba menambahkan item invalid ke keranjang.');
        }
        break;
      case 'checkout':
        clearCart(db, internalContactId);
        logger.info({ id: internalContactId }, 'L3: Aksi DB -> clearCart');
        break;
      case 'view_cart':
      case 'inquiry_product_list':
      case 'inquiry_general':
      default:
        logger.info({ intent }, 'L3: Aksi DB -> Tidak ada (Hanya Balas)');
        break;
    }

    // 6. Pembaruan Status
    await saveConversation(db, internalContactId, 'agent', responseText);
    contact.status = 'awaiting_reply';

    // 7. Eksekusi Perintah
    const command = {
      action: 'sendMessage',
      targetJid: event.chatJid,
      payload: {
        text: responseText
      }
    };
    await publisher.publish('core:outgoing', JSON.stringify(command));
    logger.info({ jid: event.chatJid }, 'L3: Pipeline Selesai. Perintah dikirim.');

  } catch (pipelineError) {
    logger.error(pipelineError, 'L3: Terjadi error fatal di dalam pipeline');
    await publisher.publish('core:outgoing', JSON.stringify({
      action: 'sendMessage',
      targetJid: event.chatJid,
      payload: { text: "Maaf, sepertinya saya sedang mengalami sedikit gangguan. Bisa ulangi lagi?" }
    }));
  } finally {
    // 8. Menyimpan Database
    await writeDb(db);
  }
}

// --- Listener Utama (Tidak Berubah) ---
subscriber.subscribe('core:incoming', (err) => {
  if (err) {
    logger.error(err, 'L3: Gagal subscribe ke [core:incoming]');
  } else {
    logger.info('L3: Berhasil subscribe ke [core:incoming]. Siap berpikir.');
  }
});

subscriber.on('message', async (channel, message) => {
  if (channel === 'core:incoming') {
    try {
      const standardEvent = JSON.parse(message);
      runCognitivePipeline(standardEvent).catch(err => {
        logger.error(err, 'L3: Error tidak tertangani di luar pipeline');
      });
    } catch (err) {
      logger.warn(err, 'L3: Gagal mem-parsing event dari Layer 2');
    }
  }
});