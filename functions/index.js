/* Kirim push notification ke perangkat penerima setiap ada pesan baru.
   Dipicu oleh penulisan pesan di Realtime Database: rooms/{roomId}/messages/{msgId}.
   Perlu paket Blaze (bayar sesuai pemakaian, ada kuota gratis) karena Cloud Functions. */

const { onValueCreated } = require("firebase-functions/v2/database");
const admin = require("firebase-admin");
const webpush = require("web-push");

admin.initializeApp();

webpush.setVapidDetails(
  process.env.VAPID_SUBJECT || "https://yossandiimran.github.io/rv/",
  process.env.VAPID_PUBLIC_KEY,
  process.env.VAPID_PRIVATE_KEY
);

const PERSONAL_RE = /^([a-z0-9_]{3,20})-([a-z0-9_]{3,20})$/;

function previewOf(m) {
  if (m.audio) return "🎤 Pesan suara";
  const text = String(m.text || "").replace(/\s+/g, " ").trim().slice(0, 120);
  return m.image ? `📷 ${text || "Foto"}` : text;
}

exports.notifyMessage = onValueCreated(
  {
    ref: "/rooms/{roomId}/messages/{msgId}",
    instance: "chat-random-cfc2c-default-rtdb",
    region: "us-central1"
  },
  async (event) => {
    const message = event.data.val();
    const { roomId } = event.params;
    if (!message || !message.uid || message.deleted) return;

    const db = admin.database();
    const users = (await db.ref("users").get()).val() || {};
    const sender = users[message.uid];
    if (!sender) return;

    // Tentukan penerima: room grup -> semua user lain, chat personal -> lawan bicara.
    let recipients = [];
    let title = sender.displayName;
    let body = previewOf(message);

    const group = (await db.ref(`roomList/${roomId}`).get()).val();
    if (group) {
      recipients = Object.keys(users).filter((uid) => uid !== message.uid);
      title = group.name;
      body = `${sender.displayName}: ${body}`;
    } else {
      const match = roomId.match(PERSONAL_RE);
      if (!match || (match[1] !== sender.username && match[2] !== sender.username)) return;
      const otherName = match[1] === sender.username ? match[2] : match[1];
      const other = Object.entries(users).find(([, u]) => u.username === otherName);
      if (!other) return;
      recipients = [other[0]];
    }

    const payload = JSON.stringify({ title, body, roomId, tag: `room-${roomId}` });

    await Promise.all(recipients.map(async (uid) => {
      const muted = (await db.ref(`mutes/${uid}/${roomId}`).get()).val();
      if (muted) return;
      const subs = (await db.ref(`pushSubs/${uid}`).get()).val() || {};

      await Promise.all(Object.entries(subs).map(async ([id, sub]) => {
        try {
          await webpush.sendNotification(sub, payload, { TTL: 3600, urgency: "high" });
        } catch (error) {
          // 404/410: langganan sudah tidak berlaku (aplikasi dihapus / izin dicabut).
          if (error.statusCode === 404 || error.statusCode === 410) {
            await db.ref(`pushSubs/${uid}/${id}`).remove();
          } else {
            console.error("push gagal", uid, error.statusCode, error.body);
          }
        }
      }));
    }));
  }
);
