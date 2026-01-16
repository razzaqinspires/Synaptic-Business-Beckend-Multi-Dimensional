// /synaptic-core/database.js
import { promises as fs } from 'fs';
import path from 'path';
import crypto from 'crypto'; // Built-in: untuk membuat ID unik

const DB_PATH = path.resolve(process.cwd(), 'core_db.json');

// Template database kosong (Skema v3 - dengan Keranjang)
const DB_TEMPLATE = {
  contacts: {},     // Kunci: internalContactId
  jid_map: {},      // Kunci: JID (lid atau s.whatsapp.net)
  products: {},     // Kunci: SKU
  conversations: {}, // Kunci: internalContactId
  carts: {}         // <-- TAMBAHAN BARU: Kunci: internalContactId
};

// --- FUNGSI I/O UTAMA ---

/**
 * Membaca seluruh database dari file ke memori.
 */
async function readDb() {
  try {
    const data = await fs.readFile(DB_PATH, 'utf-8');
    return JSON.parse(data);
  } catch (error) {
    if (error.code === 'ENOENT') {
      console.log('[DB] File tidak ditemukan, membuat db.json baru...');
      await writeDb(DB_TEMPLATE);
      return DB_TEMPLATE;
    }
    console.error('[DB] Gagal membaca database:', error);
    throw error;
  }
}

/**
 * Menulis seluruh objek database ke file.
 */
async function writeDb(data) {
  try {
    // Menulis dengan 2 spasi indentasi
    await fs.writeFile(DB_PATH, JSON.stringify(data, null, 2));
  } catch (error) {
    console.error('[DB] Gagal menulis ke database:', error);
  }
}

// --- HELPER KONTAK & KONVERSASI ---

/**
 * Mencari ID kontak internal berdasarkan JID.
 * Jika tidak ada, buat kontak baru dan petakan JID-nya.
 */
function getOrRegisterContactId(db, senderJid, senderName) {
  let internalContactId = db.jid_map[senderJid];

  if (internalContactId) {
    if (db.contacts[internalContactId]) {
      // Kontak Ditemukan. Perbarui info
      db.contacts[internalContactId].pushName = senderName;
      db.contacts[internalContactId].lastSeen = new Date().toISOString();
    } else {
      // Data korup: JID map ada tapi kontak tidak ada.
      internalContactId = null; 
    }
  }
  
  if (!internalContactId) {
    // Kontak Baru
    internalContactId = crypto.randomUUID();
    db.contacts[internalContactId] = {
      pushName: senderName,
      level: 'new',
      status: 'idle',
      lastSeen: new Date().toISOString(),
      createdAt: new Date().toISOString()
    };
    db.jid_map[senderJid] = internalContactId;
    console.log(`[DB] Kontak baru terdaftar: ${senderName} (${senderJid}) -> ${internalContactId}`);
  }
  
  return { internalContactId, contact: db.contacts[internalContactId] };
}

/**
 * Menyimpan log percakapan menggunakan ID Internal
 */
function saveConversation(db, internalContactId, role, content) {
  if (!db.conversations[internalContactId]) {
    db.conversations[internalContactId] = [];
  }
  
  db.conversations[internalContactId].push({
    role, // 'user' or 'agent'
    content,
    timestamp: new Date().toISOString()
  });
  
  // Pangkas riwayat lama
  if (db.conversations[internalContactId].length > 50) {
    db.conversations[internalContactId].shift();
  }
}


// --- HELPER KERANJANG (BARU) ---

/**
 * Mengambil keranjang kontak, atau membuat yang baru.
 */
function getCart(db, internalContactId) {
  if (!db.carts[internalContactId]) {
    db.carts[internalContactId] = {
      items: {}, // Kunci: SKU
      totalAmount: 0,
      updatedAt: new Date().toISOString()
    };
  }
  return db.carts[internalContactId];
}

/**
 * Menambahkan item ke keranjang.
 * Menerima objek 'product' lengkap dan 'quantity'.
 */
function addItemToCart(cart, product, quantity) {
  const sku = product.sku;
  
  if (cart.items[sku]) {
    // Item sudah ada, tambahkan quantity
    cart.items[sku].quantity += quantity;
  } else {
    // Item baru
    cart.items[sku] = {
      name: product.name,
      price: product.price,
      quantity: quantity
    };
  }
  
  // Hitung ulang total
  cart.totalAmount = 0;
  for (const itemSku in cart.items) {
    cart.totalAmount += cart.items[itemSku].price * cart.items[itemSku].quantity;
  }
  cart.updatedAt = new Date().toISOString();
  
  return cart;
}

/**
 * Mengosongkan keranjang (setelah checkout)
 */
function clearCart(db, internalContactId) {
  if (db.carts[internalContactId]) {
    db.carts[internalContactId] = {
      items: {},
      totalAmount: 0,
      updatedAt: new Date().toISOString()
    };
  }
  return db.carts[internalContactId];
}

// --- EKSPOR GABUNGAN ---
export {
  readDb,
  writeDb,
  getOrRegisterContactId,
  saveConversation,
  getCart,
  addItemToCart,
  clearCart
};