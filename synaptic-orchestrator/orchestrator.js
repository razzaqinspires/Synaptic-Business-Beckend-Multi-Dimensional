// /synaptic-orchestrator/orchestrator.js
import pino from 'pino';
import { publisher, subscriber } from './redisClient.js';

const logger = pino({
  level: 'info',
  transport: { target: 'pino-pretty', options: { colorize: true } }
});

logger.info('Memulai Service Orchestrator (Layer 2)...');

/**
 * Menerjemahkan data mentah Baileys menjadi format event standar
 * VERSI KETAT (Strict Version)
 */
function translateToStandardEvent(rawMessage) {
  
  const isGroup = rawMessage.key.remoteJid.endsWith('@g.us');
  
  // Menentukan siapa pengirim sebenarnya
  const senderJid = isGroup ? rawMessage.key.participant : rawMessage.key.remoteJid;
  
  // Menentukan di mana obrolan terjadi
  const chatJid = rawMessage.key.remoteJid;

  return {
    platform: 'whatsapp',
    chatJid: chatJid,     // JID grup (g.us) ATAU JID pengguna (s.whatsapp.net)
    senderJid: senderJid, // JID pengguna (s.whatsapp.net) ATAU JID LID (lid)
    senderName: rawMessage.pushName,
    timestamp: rawMessage.messageTimestamp,
    text: rawMessage.message?.conversation || rawMessage.message?.extendedTextMessage?.text || null,
    isGroup: isGroup,
    raw: rawMessage
  };
}

/**
 * Menerjemahkan perintah standar dari L3 menjadi format Baileys
 */
function translateToBaileysCommand(standardCommand) {
  if (standardCommand.action === 'sendMessage') {
    return {
      action: 'sendMessage',
      targetJid: standardCommand.targetJid, // Ini harus berupa chatJid
      payload: standardCommand.payload
    };
  }
  return null;
}

// --- TUGAS 1: Mendengar dari Layer 1, Meneruskan ke Layer 3 ---
subscriber.subscribe('whatsapp:incoming', (err) => {
  if (err) {
    logger.error(err, 'Gagal subscribe ke [whatsapp:incoming]');
  } else {
    logger.info('Berhasil subscribe ke [whatsapp:incoming]');
  }
});

// --- TUGAS 2: Mendengar dari Layer 3, Meneruskan ke Layer 1 ---
subscriber.subscribe('core:outgoing', (err) => {
  if (err) {
    logger.error(err, 'Gagal subscribe ke [core:outgoing]');
  } else {
    logger.info('Berhasil subscribe ke [core:outgoing]');
  }
});

// --- Event Listener Utama ---
subscriber.on('message', async (channel, message) => {
  
  // ALUR: L1 -> L2 -> L3
  if (channel === 'whatsapp:incoming') {
    try {
      const rawMessage = JSON.parse(message);
      const standardEvent = translateToStandardEvent(rawMessage);
      
      await publisher.publish('core:incoming', JSON.stringify(standardEvent));
      logger.info({ sender: standardEvent.senderJid, chat: standardEvent.chatJid }, 'L2: Pesan diterjemahkan ke L3');

    } catch (err) {
      logger.error(err, 'L2: Gagal memproses [whatsapp:incoming]');
    }
  }

  // ALUR: L3 -> L2 -> L1
  if (channel === 'core:outgoing') {
    try {
      const standardCommand = JSON.parse(message);
      const baileysCommand = translateToBaileysCommand(standardCommand);
      
      if (baileysCommand) {
        await publisher.publish('transport:command', JSON.stringify(baileysCommand));
        logger.info({ jid: baileysCommand.targetJid }, 'L2: Perintah diterjemahkan ke L1');
      }

    } catch (err) {
      logger.error(err, 'L2: Gagal memproses [core:outgoing]');
    }
  }
});