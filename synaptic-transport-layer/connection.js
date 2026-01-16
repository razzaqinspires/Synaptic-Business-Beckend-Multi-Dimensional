// /synaptic-transport-layer/connection.js
import makeWASocket, {
  DisconnectReason,
  fetchLatestBaileysVersion,
  isJidGroup,
  useMultiFileAuthState
} from '@whiskeysockets/baileys';
import qrcode from 'qrcode-terminal';
import pino from 'pino';
import { publisher, subscriber } from './redisClient.js';

const logger = pino({
  level: 'info',
  transport: { target: 'pino-pretty', options: { colorize: true } }
});

const SESSION_FOLDER = './session_auth';

// [PERBAIKAN ARSITEKTUR]
// Variabel 'sock' harus global agar bisa diakses oleh listener Redis
// dan diperbarui oleh 'connectToWhatsApp'.
let sock; 

/**
 * [FUNGSI BARU]
 * Fungsi ini hanya dijalankan SATU KALI saat service dimulai.
 * Ia mendaftarkan listener Redis yang permanen.
 */
async function startRedisListener() {
  await subscriber.subscribe('transport:command', (err) => {
    if (err) {
      logger.error(err, 'Gagal subscribe ke [transport:command]');
    } else {
      logger.info('Berhasil subscribe ke [transport:command]. Menunggu perintah...');
    }
  });

  // Listener ini sekarang terdaftar SATU KALI dan permanen.
  subscriber.on('message', async (channel, message) => {
    if (channel === 'transport:command') {
      
      // Periksa apakah 'sock' ada dan terhubung sebelum mencoba mengirim.
      if (!sock || sock.ws.readyState !== 1) { // 1 = WebSocket OPEN
         logger.warn('Perintah diterima dari L2, tapi socket WA tidak terhubung. Mengabaikan.');
         return; // Hentikan eksekusi jika WA tidak online
      }

      try {
        const command = JSON.parse(message);
        logger.info(command, 'Perintah Diterima dari Layer 2');
        
        if (command.action === 'sendMessage') {
          await sock.sendMessage(command.targetJid, command.payload);
          logger.info({ jid: command.targetJid }, 'Pesan terkirim (eksekusi L1)');
        }

      } catch (err) {
        logger.error(err, 'Gagal mengeksekusi perintah dari Layer 2');
      }
    }
  });
}

/**
 * Fungsi ini menangani koneksi Baileys.
 * Fungsi ini BISA dijalankan berkali-kali (saat re-koneksi).
 */
async function connectToWhatsApp() {
  const { state, saveCreds } = await useMultiFileAuthState(SESSION_FOLDER);
  const { version, isLatest } = await fetchLatestBaileysVersion();
  
  logger.info(`Menggunakan Baileys v${version.join('.')}, Terbaru: ${isLatest}`);

  // 'sock' di sini memperbarui variabel 'sock' global.
  sock = makeWASocket({
    version,
    printQRInTerminal: false,
    auth: state,
    logger,
    browser: ['SYNAPTIC-Agent', 'Chrome', '1.0.0']
  });

  // --- Penanganan Event Koneksi ---
  sock.ev.on('connection.update', (update) => {
    const { connection, lastDisconnect, qr } = update;

    if (qr) {
      logger.info('QR Code diterima, scan di bawah ini:');
      qrcode.generate(qr, { small: true });
    }

    if (connection === 'close') {
      const shouldReconnect =
        lastDisconnect.error?.output?.statusCode !== DisconnectReason.loggedOut;
      
      logger.warn(`Koneksi ditutup. Alasan: ${lastDisconnect.error?.message}. Coba sambung ulang: ${shouldReconnect}`);

      if (shouldReconnect) {
        connectToWhatsApp();
      } else {
        logger.error('Koneksi GAGAL. Hapus folder ' + SESSION_FOLDER + ' dan mulai ulang.');
      }
    } else if (connection === 'open') {
      logger.info('Koneksi WhatsApp berhasil dibuka.');
    }
  });

  // --- Penanganan Event Sesi ---
  sock.ev.on('creds.update', saveCreds);

  // --- Penanganan Event Pesan Masuk (L1 -> L2) ---
  sock.ev.on('messages.upsert', async (m) => {
    const msg = m.messages[0];

    // Filter 1: Hanya proses notifikasi baru
    if (m.type !== 'notify') {
      return;
    }
    
    // Filter 2: Abaikan pesan dari bot sendiri atau grup
    // [PERBAIKAN SINTAKS '||'] Baris ini sudah benar secara sintaksis.
    if (!msg.message || msg.key.fromMe || isJidGroup(msg.key.remoteJid)) {
      return;
    }
    
    logger.info({ jid: msg.key.remoteJid }, 'Pesan Diterima (Layer 1)');

    try {
      const payload = JSON.stringify(msg);
      await publisher.publish('whatsapp:incoming', payload);
    } catch (err) {
      logger.error(err, 'GAGAL menerbitkan pesan ke Redis');
    }
  });

}

// --- BLOK EKSEKUSI UTAMA ---
logger.info('Memulai Service Transport (Layer 1)...');

// Jalankan listener Redis SATU KALI
startRedisListener();

// Jalankan koneksi Baileys
connectToWhatsApp();