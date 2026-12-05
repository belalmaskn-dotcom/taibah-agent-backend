require('dotenv').config();

const express = require('express');
const axios = require('axios');
const { Pool } = require('pg');
const XLSX = require('xlsx');
const path = require('path');
const fs = require('fs');

const {
  generateReplyDetailed,
  generateStickerReply,
  isViewingRequest,
  extractViewingData,
  detectCurrentProperty,
} = require('./agentBrain');

const { registerDashboard } = require('./dashboard');

const app = express();

// Render يمرر الطلبات عن طريق proxy
app.set('trust proxy', 1);

app.use(
  express.json({
    limit: '25mb',
  })
);

const PORT =
  Number(process.env.PORT) ||
  3000;

const VERIFY_TOKEN =
  process.env.WHATSAPP_VERIFY_TOKEN ||
  '';

const WHATSAPP_TOKEN =
  process.env.WHATSAPP_TOKEN ||
  '';

const PHONE_NUMBER_ID =
  process.env.WHATSAPP_PHONE_NUMBER_ID ||
  '';

const DATABASE_URL =
  process.env.DATABASE_URL ||
  '';

const OPENAI_API_KEY =
  process.env.OPENAI_API_KEY ||
  '';

const ANTHROPIC_API_KEY =
  process.env.ANTHROPIC_API_KEY ||
  '';

// موديل صغير وسريع لفهم "هل العميل يبي يوقف؟"
const INTENT_MODEL =
  process.env.INTENT_MODEL ||
  'claude-haiku-5-5';

const ADMIN_REPORT_CODE =
  process.env.ADMIN_REPORT_CODE ||
  '';

const ADMIN_WHATSAPP_NUMBERS =
  String(
    process.env.ADMIN_WHATSAPP_NUMBERS ||
    ''
  )
    .split(',')
    .map(
      (number) =>
        number.replace(/\D/g, '')
    )
    .filter(Boolean);

const CONTACT_NUMBER =
  process.env.CONTACT_NUMBER ||
  '0564685620';

// كلمة سر الداشبورد (لو ما انحطت، تستخدم كلمة سر التقرير)
const DASHBOARD_PASSWORD =
  process.env.DASHBOARD_PASSWORD ||
  ADMIN_REPORT_CODE;


// =====================================================
// المدير العام (التحويل لما البوت ما يعرف يرد)
// =====================================================

// الرقم اللي يظهر للعميل
const MANAGER_DISPLAY_NUMBER =
  process.env.MANAGER_DISPLAY_NUMBER ||
  '0544574050';

// رقم واتساب المدير بالصيغة الدولية (لإرسال التنبيه)
const MANAGER_WHATSAPP_NUMBER =
  String(
    process.env.MANAGER_WHATSAPP_NUMBER ||
    '966544574050'
  ).replace(/\D/g, '');

// =====================================================
// القوالب (رسائل نرسلها للعملاء من نفسنا)
// =====================================================

// رابط السيرفر نفسه (عشان واتساب يقدر يحمّل الفيديو منه)
const PUBLIC_BASE_URL =
  (
    process.env.PUBLIC_BASE_URL ||
    'https://taibah-agent-backend.onrender.com'
  ).replace(/\/$/, '');

// كل قالب له كلمة تكتبها بعد كلمة السر
// مثال: 102030 رونق 0551234567
const TEMPLATES = {

  'رونق': {
    name: 'rawnaq_project',
    language: 'ar',
    videoFile: 'rawnaq.mp4',
    // هذا النص يتحفظ في المحادثة عشان البوت يعرف إن العميل وصله عرض الرونق
    logText:
`[قالب مرسل للعميل: مشروع الرونق]
السلام عليكم ورحمة الله 🌹
نقدّم لك مشروع الرونق 🏛️ شقق فندقية بتصميم أندلسي فاخر في المدينة المنورة.
مواصفات الشقة: المساحة 135 م²، 4 غرف + صالة + مطبخ، 3 دورات مياه، ملحق خاص للعاملة.
خدمات المشروع: صالات استقبال للرجال والنساء، نادي رياضي، غرف خاصة للسائقين، مواقف سيارات.
للتفاصيل والأسعار: أزرار (اتصل بالمدير / أبي التفاصيل / احجز شراء) أو 0544574050`,
  },
};

// أقصى عدد أرقام في أمر واتساب الواحد
const MAX_NUMBERS_PER_COMMAND = 200;

// الفاصل الافتراضي بين رسالة والتي بعدها (بالثواني) عند إرسال القوالب
const DEFAULT_SEND_DELAY_SECONDS =
  Number(process.env.DEFAULT_SEND_DELAY_SECONDS) || 8;

// أقصى عدد أرقام في الحملة الواحدة من اللوحة
const MAX_NUMBERS_PER_CAMPAIGN = 500;


// قالب تنبيه المدير (يوصل حتى لو المدير ما راسل البوت آخر 24 ساعة)
const MANAGER_ALERT_TEMPLATE =
  process.env.MANAGER_ALERT_TEMPLATE ||
  'manager_alert';

// نسجّل آخر مرة كل رقم راسل فيها البوت (عشان نعرف هل نقدر نبعتله رسالة عادية)
const lastInboundAt =
  new Map();

const SESSION_WINDOW_MS =
  23 * 60 * 60 * 1000;

function isWithin24h(phone) {

  return (
    Date.now() -
    (lastInboundAt.get(normalizePhone(phone)) || 0)
  ) < SESSION_WINDOW_MS;
}


// =====================================================
// العقار المميز (إعلان التيك توك)
// أي عميل يسأل عنه، البوت يرسل له الصورة والتفاصيل
// =====================================================

const FEATURED = {

  imageFile: 'tiktok-building.jpg',

  marker:
    '[عقار إعلان التيك توك — عمارة تجارية حي البحر]',

  caption:
`أهلاً وحياك الله 🌹
هذا العقار اللي في إعلان التيك توك:

🏢 عمارة تجارية للبيع في حي البحر، المدينة المنورة

• المساحة: 210 م²، واجهة رخام، بناء كامل
• 4 أدوار: 9 شقق ومحلين بعدادات منفصلة
• كل شقة: غرفتين وصالة ومطبخ وحمام
• مؤجرة بالكامل (محلات وشقق)
• الدخل لا يقل عن 250 ألف، والعائد السنوي يتجاوز 10٪
• عمرها 9 سنوات فقط
• أمام المسجد الأحمر، وتبعد كيلو ونصف عن المسجد النبوي ومسجد قباء، وقريبة جدًا من جادة

💰 المطلوب: 1,990,000 ريال
أقل سعر في السوق للجادين فقط.

📍 الموقع:
https://maps.app.goo.gl/SSZGwraAQD2SUUqN8?g_st=iw

لأي سؤال اكتب لنا هنا، أو تواصل مع المدير العام: ${process.env.MANAGER_DISPLAY_NUMBER || '0544574050'} 📞`,
};


// ما نزعج المدير بنفس العميل أكثر من مرة كل 30 دقيقة
const MANAGER_ALERT_COOLDOWN_MS =
  30 * 60 * 1000;

const lastManagerAlert =
  new Map();


// =====================================================
// PostgreSQL
// =====================================================

const pool =
  new Pool({
    connectionString:
      DATABASE_URL,

    ssl:
      DATABASE_URL &&
      !DATABASE_URL.includes(
        'localhost'
      )
        ? {
            rejectUnauthorized:
              false,
          }
        : false,
  });


pool.on(
  'error',
  (err) => {
    console.error(
      'PostgreSQL pool error:',
      err
    );
  }
);


// =====================================================
// إنشاء الجداول
// =====================================================

async function initializeDatabase() {

  await pool.query(`
    CREATE TABLE IF NOT EXISTS conversations (
      id SERIAL PRIMARY KEY,
      customer_phone VARCHAR(30) NOT NULL,
      role VARCHAR(20) NOT NULL,
      message TEXT,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    );
  `);

  await pool.query(`
    CREATE INDEX IF NOT EXISTS idx_conversations_phone
    ON conversations(customer_phone);
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS viewing_requests (
      id SERIAL PRIMARY KEY,
      customer_phone VARCHAR(30) NOT NULL,
      property_name TEXT,
      requested_day VARCHAR(100),
      requested_time VARCHAR(100),
      customer_type VARCHAR(50),
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    );
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS viewing_sessions (
      customer_phone VARCHAR(30) PRIMARY KEY,
      property_name TEXT,
      requested_day VARCHAR(100),
      requested_time VARCHAR(100),
      customer_type VARCHAR(50),
      status VARCHAR(30) DEFAULT 'active',
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    );
  `);

  // جدول جديد: الأسئلة اللي تحولت للمدير
  await pool.query(`
    CREATE TABLE IF NOT EXISTS manager_escalations (
      id SERIAL PRIMARY KEY,
      customer_phone VARCHAR(30) NOT NULL,
      question TEXT,
      manager_notified BOOLEAN DEFAULT false,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    );
  `);

  // حملات إرسال القوالب (رسالة كل X ثانية في الخلفية)
  await pool.query(`
    CREATE TABLE IF NOT EXISTS campaigns (
      id SERIAL PRIMARY KEY,
      template_key VARCHAR(50) NOT NULL,
      template_name VARCHAR(100) NOT NULL,
      delay_seconds INT NOT NULL DEFAULT 8,
      status VARCHAR(20) NOT NULL DEFAULT 'running',
      notify_phone VARCHAR(30),
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      finished_at TIMESTAMP
    );
  `);

  // كل رسالة قالب (في الطابور أو مرسلة) وحالتها: أُرسلت / وصلت / قُرئت / فشلت
  await pool.query(`
    CREATE TABLE IF NOT EXISTS template_messages (
      id SERIAL PRIMARY KEY,
      campaign_id INT,
      customer_phone VARCHAR(30) NOT NULL,
      template_key VARCHAR(50),
      template_name VARCHAR(100),
      status VARCHAR(20) NOT NULL DEFAULT 'queued',
      wamid TEXT,
      error_code INT,
      error_text TEXT,
      queued_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      sent_at TIMESTAMP,
      delivered_at TIMESTAMP,
      read_at TIMESTAMP,
      failed_at TIMESTAMP
    );
  `);

  await pool.query(`
    CREATE INDEX IF NOT EXISTS idx_template_messages_phone
    ON template_messages(customer_phone);
  `);

  await pool.query(`
    CREATE INDEX IF NOT EXISTS idx_template_messages_wamid
    ON template_messages(wamid);
  `);

  await pool.query(`
    CREATE INDEX IF NOT EXISTS idx_template_messages_campaign
    ON template_messages(campaign_id, status);
  `);

  // ربط رسالة القالب في المحادثة بحالتها (لعرض علامات الصح)
  await pool.query(`
    ALTER TABLE conversations
    ADD COLUMN IF NOT EXISTS template_msg_id INT;
  `);

  // جدول جديد: لما العميل يوقف المحادثة، البوت يبدأ معه من جديد
  // (المحادثة القديمة تبقى محفوظة في اللوحة، بس البوت ما يقرأها)
  await pool.query(`
    CREATE TABLE IF NOT EXISTS conversation_resets (
      customer_phone VARCHAR(30) PRIMARY KEY,
      after_id INT NOT NULL DEFAULT 0,
      reset_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    );
  `);

  // التقارير اليومية للمدير
  await pool.query(`
    CREATE TABLE IF NOT EXISTS daily_reports (
      report_date DATE PRIMARY KEY,
      full_text TEXT,
      sent_at TIMESTAMP
    );
  `);

  // إيقاف البوت لعميل معيّن (لما المدير يرد بنفسه)
  await pool.query(`
    CREATE TABLE IF NOT EXISTS bot_paused (
      customer_phone VARCHAR(30) PRIMARY KEY,
      paused_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    );
  `);

  console.log(
    'Database tables ready'
  );
}


// =====================================================
// Health
// =====================================================

app.get(
  '/',
  (req, res) => {
    res
      .status(200)
      .send(
        'Taibah AI Agent is running'
      );
  }
);


// ملفات الفيديو للقوالب (واتساب يحمّلها من هنا)
app.get(
  '/media/:file',
  (req, res) => {

    const file =
      path.basename(
        String(req.params.file || '')
      );

    if (!/\.(mp4|jpg|jpeg|png)$/i.test(file)) {
      return res.sendStatus(404);
    }

    const fullPath =
      path.join(__dirname, file);

    if (!fs.existsSync(fullPath)) {
      return res.sendStatus(404);
    }

    res.sendFile(fullPath);
  }
);


app.get(
  '/health',
  async (req, res) => {

    try {

      await pool.query(
        'SELECT 1'
      );

      res.json({
        ok: true,
        database: true,
      });

    } catch (err) {

      console.error(
        'Health check error:',
        err
      );

      res
        .status(500)
        .json({
          ok: false,
          database: false,
        });
    }
  }
);


// =====================================================
// Webhook verification
// =====================================================

app.get(
  '/webhook',
  (req, res) => {

    const mode =
      req.query['hub.mode'];

    const token =
      req.query['hub.verify_token'];

    const challenge =
      req.query['hub.challenge'];

    if (
      mode === 'subscribe' &&
      token === VERIFY_TOKEN
    ) {

      console.log(
        'Webhook verified'
      );

      return res
        .status(200)
        .send(challenge);
    }

    return res.sendStatus(
      403
    );
  }
);


// =====================================================
// WhatsApp helpers
// =====================================================

function normalizePhone(
  phone
) {

  return String(
    phone || ''
  ).replace(
    /\D/g,
    ''
  );
}


function isAdminPhone(
  phone
) {

  const normalized =
    normalizePhone(
      phone
    );

  return ADMIN_WHATSAPP_NUMBERS.includes(
    normalized
  );
}


// =====================================================
// تتبع حالة التسليم (وصلت / فشلت / اتقرأت)
// واتساب يرد "تم" لما يقبل الطلب، وبعدها يبعت حالة الرسالة
// الفعلية على الويب هوك. هنا نسجّلها في اللوجات.
// =====================================================

// رسائل القوالب اللي أرسلناها (نتابع كل حالاتها)
// المفتاح: رقم الرسالة عند واتساب (wamid)
const trackedMessages =
  new Map();

const MAX_TRACKED_MESSAGES = 2000;


function trackMessage(
  id,
  to,
  templateName
) {

  if (!id) {
    return;
  }

  trackedMessages.set(
    id,
    {
      to,
      template: templateName,
      at: Date.now(),
    }
  );

  // نحافظ على حجم الذاكرة: نحذف أقدم رسالة لو زاد العدد
  if (trackedMessages.size > MAX_TRACKED_MESSAGES) {

    const oldest =
      trackedMessages.keys().next().value;

    trackedMessages.delete(oldest);
  }
}


// تفسير أشهر أكواد الفشل (للمساعدة فقط، والكود الأصلي يظهر دائمًا)
const FAILURE_HINTS = {
  131026: 'غالبًا الرقم ليس على واتساب، أو لم يقبل شروط واتساب، أو تطبيقه قديم.',
  131042: 'غالبًا مشكلة في وسيلة الدفع أو أهلية الحساب. راجع وسيلة الدفع في Meta Business.',
  131049: 'واتساب قرر عدم التسليم للحفاظ على جودة التجربة (غالبًا حد رسائل التسويق لهذا العميل).',
  130472: 'رقم العميل ضمن تجربة من واتساب تمنع وصول رسائل التسويق إليه.',
  131047: 'مرّت أكثر من 24 ساعة على آخر رسالة من هذا الرقم، فالرسالة العادية لا تصل (يلزم قالب).',
  131048: 'تجاوز حد الرسائل المصنّفة كسبام.',
  131056: 'تجاوز الحد المسموح للمراسلة بين الرقمين في وقت قصير.',
  131053: 'مشكلة في تحميل الوسائط (فيديو أو صورة). تحقق من الرابط والحجم والصيغة.',
  132001: 'القالب غير موجود بهذا الاسم أو اللغة.',
  132012: 'متغيرات القالب لا تطابق ما تم إرساله.',
  132015: 'القالب موقوف مؤقتًا بسبب انخفاض الجودة.',
  132016: 'القالب معطّل.',
  133010: 'رقم واتساب الخاص بالبوت غير مسجّل.',
};


function handleStatusUpdate(
  status
) {

  if (!status) {
    return;
  }

  const tracked =
    trackedMessages.get(
      status.id
    );

  const failed =
    status.status === 'failed';

  // الرسائل العادية (ردود البوت): نسجّل فشلها فقط، عشان اللوجات ما تزدحم
  if (!failed && !tracked) {
    return;
  }

  const who =
    status.recipient_id ||
    tracked?.to ||
    'غير معروف';

  const templateLabel =
    tracked
      ? ` (قالب ${tracked.template})`
      : '';

  if (failed) {

    const err =
      (status.errors && status.errors[0]) ||
      {};

    const detail =
      err.error_data?.details ||
      err.message ||
      err.title ||
      '';

    console.error(
      `❌ فشل التسليم إلى ${who}${templateLabel} — الكود ${err.code ?? 'غير معروف'}: ${err.title || ''} ${detail}`.trim()
    );

    const hint =
      FAILURE_HINTS[err.code];

    if (hint) {
      console.error(
        `   ↳ السبب المحتمل: ${hint}`
      );
    }

    console.error(
      '   التفاصيل الكاملة:',
      JSON.stringify(
        status.errors || status
      )
    );

    return;
  }

  const labels = {
    sent: '📤 واتساب أرسلها',
    delivered: '✅ وصلت لجهاز العميل',
    read: '👁️ العميل قرأها',
  };

  const category =
    status.pricing?.category
      ? ` — تصنيف: ${status.pricing.category}`
      : '';

  console.log(
    `${labels[status.status] || status.status}: ${who}${templateLabel}${category}`
  );
}


// نخزّن حالة رسالة القالب في قاعدة البيانات (لعرض علامات الصح في اللوحة)
const STATUS_RANK = {
  sent: 1,
  delivered: 2,
  read: 3,
};

async function persistStatus(
  status
) {

  if (!status || !status.id) {
    return;
  }

  if (status.status === 'failed') {

    const err =
      (status.errors && status.errors[0]) ||
      {};

    const text =
      [
        err.title,
        err.error_data?.details || err.message,
      ]
        .filter(Boolean)
        .join(' — ')
        .slice(0, 500);

    await pool.query(
      `
      UPDATE template_messages
      SET status = 'failed',
          error_code = $2,
          error_text = $3,
          failed_at = CURRENT_TIMESTAMP
      WHERE wamid = $1
        AND status IN ('queued', 'sending', 'sent')
      `,
      [
        status.id,
        err.code || null,
        text,
      ]
    );

    return;
  }

  const rank =
    STATUS_RANK[status.status];

  if (!rank) {
    return;
  }

  const column = {
    sent: 'sent_at',
    delivered: 'delivered_at',
    read: 'read_at',
  }[status.status];

  const epoch =
    Number(status.timestamp) || null;

  // الحالة ما ترجع لورا أبدًا (مثلًا "قُرئت" ما تتحول لـ "وصلت" لو الإشعارات وصلت مبعثرة)
  await pool.query(
    `
    UPDATE template_messages
    SET status = CASE
          WHEN $2::int > CASE status
                           WHEN 'sent' THEN 1
                           WHEN 'delivered' THEN 2
                           WHEN 'read' THEN 3
                           ELSE 0
                         END
          THEN $3::text
          ELSE status
        END,
        ${column} = COALESCE(
          ${column},
          to_timestamp(
            COALESCE(
              $4::double precision,
              EXTRACT(EPOCH FROM CURRENT_TIMESTAMP)
            )
          )
        )
    WHERE wamid = $1
      AND status <> 'failed'
    `,
    [
      status.id,
      rank,
      status.status,
      epoch,
    ]
  );
}


// =====================================================
// إرسال رسالة نصية
// =====================================================

async function sendWhatsAppText(
  to,
  body
) {

  if (
    !WHATSAPP_TOKEN ||
    !PHONE_NUMBER_ID
  ) {

    console.error(
      'WhatsApp credentials missing'
    );

    return false;
  }

  try {

    await axios.post(

      `https://graph.facebook.com/v23.0/${PHONE_NUMBER_ID}/messages`,

      {
        messaging_product:
          'whatsapp',

        recipient_type:
          'individual',

        to:
          normalizePhone(to),

        type:
          'text',

        text: {
          preview_url:
            false,

          body:
            String(body || ''),
        },
      },

      {
        headers: {
          Authorization:
            `Bearer ${WHATSAPP_TOKEN}`,

          'Content-Type':
            'application/json',
        },

        timeout:
          30000,
      }
    );

    return true;

  } catch (err) {

    console.error(
      'WhatsApp send text error:',
      JSON.stringify(
        err.response?.data ||
          err.message,
        null,
        2
      )
    );

    return false;
  }
}


// =====================================================
// إرسال صورة (برابط) مع تعليق
// =====================================================

async function sendWhatsAppImage(
  to,
  imageUrl,
  caption = ''
) {

  if (
    !WHATSAPP_TOKEN ||
    !PHONE_NUMBER_ID
  ) {
    return false;
  }

  try {

    await axios.post(

      `https://graph.facebook.com/v23.0/${PHONE_NUMBER_ID}/messages`,

      {
        messaging_product: 'whatsapp',
        to: normalizePhone(to),
        type: 'image',
        image: {
          link: imageUrl,
          caption: String(caption || '').slice(0, 1000),
        },
      },

      {
        headers: {
          Authorization:
            `Bearer ${WHATSAPP_TOKEN}`,
          'Content-Type':
            'application/json',
        },
        timeout: 30000,
      }
    );

    return true;

  } catch (err) {

    console.error(
      'WhatsApp send image error:',
      JSON.stringify(
        err.response?.data ||
          err.message,
        null,
        2
      )
    );

    return false;
  }
}


// =====================================================
// معلومات ملف WhatsApp Media
// =====================================================

async function getWhatsAppMediaInfo(
  mediaId
) {

  if (
    !mediaId ||
    !WHATSAPP_TOKEN
  ) {
    return null;
  }

  try {

    const response =
      await axios.get(

        `https://graph.facebook.com/v23.0/${mediaId}`,

        {
          headers: {
            Authorization:
              `Bearer ${WHATSAPP_TOKEN}`,
          },

          timeout:
            30000,
        }
      );

    return response.data;

  } catch (err) {

    console.error(
      'Get WhatsApp media info error:',
      JSON.stringify(
        err.response?.data ||
          err.message,
        null,
        2
      )
    );

    return null;
  }
}


// =====================================================
// تحميل WhatsApp Media
// =====================================================

async function downloadWhatsAppMedia(
  mediaId
) {

  const info =
    await getWhatsAppMediaInfo(
      mediaId
    );

  if (
    !info ||
    !info.url
  ) {
    return null;
  }

  try {

    const response =
      await axios.get(
        info.url,
        {
          headers: {
            Authorization:
              `Bearer ${WHATSAPP_TOKEN}`,
          },

          responseType:
            'arraybuffer',

          timeout:
            60000,
        }
      );

    return {
      buffer:
        Buffer.from(
          response.data
        ),

      mimeType:
        info.mime_type ||
        response.headers['content-type'] ||
        'application/octet-stream',

      sha256:
        info.sha256 ||
        null,

      fileSize:
        info.file_size ||
        null,
    };

  } catch (err) {

    console.error(
      'Download WhatsApp media error:',
      JSON.stringify(
        err.response?.data ||
          err.message,
        null,
        2
      )
    );

    return null;
  }
}


// =====================================================
// تحويل الريكورد إلى نص
// =====================================================

function extensionFromMimeType(
  mimeType = ''
) {

  const type =
    String(
      mimeType
    ).toLowerCase();

  if (type.includes('ogg')) {
    return 'ogg';
  }

  if (
    type.includes('mpeg') ||
    type.includes('mp3')
  ) {
    return 'mp3';
  }

  if (
    type.includes('mp4') ||
    type.includes('m4a')
  ) {
    return 'm4a';
  }

  if (type.includes('wav')) {
    return 'wav';
  }

  if (type.includes('webm')) {
    return 'webm';
  }

  return 'ogg';
}


async function transcribeAudio(
  audioBuffer,
  mimeType
) {

  if (!OPENAI_API_KEY) {

    console.error(
      'OPENAI_API_KEY is missing'
    );

    return null;
  }

  if (
    !audioBuffer ||
    !audioBuffer.length
  ) {
    return null;
  }

  try {

    const extension =
      extensionFromMimeType(
        mimeType
      );

    const form =
      new FormData();

    const blob =
      new Blob(
        [audioBuffer],
        {
          type:
            mimeType ||
            'audio/ogg',
        }
      );

    form.append(
      'file',
      blob,
      `voice.${extension}`
    );

    form.append(
      'model',
      'gpt-4o-mini-transcribe'
    );

    const response =
      await axios.post(

        'https://api.openai.com/v1/audio/transcriptions',

        form,

        {
          headers: {
            Authorization:
              `Bearer ${OPENAI_API_KEY}`,
          },

          timeout:
            120000,

          maxBodyLength:
            Infinity,

          maxContentLength:
            Infinity,
        }
      );

    const text =
      response.data?.text;

    if (
      !text ||
      !String(text).trim()
    ) {
      return null;
    }

    console.log(
      'Voice transcription:',
      String(text).trim()
    );

    return String(
      text
    ).trim();

  } catch (err) {

    console.error(
      'Audio transcription error:',
      JSON.stringify(
        err.response?.data ||
          err.message,
        null,
        2
      )
    );

    return null;
  }
}


// =====================================================
// Sticker → وصف نصي
// =====================================================

async function describeSticker(
  stickerBuffer,
  mimeType
) {

  if (!OPENAI_API_KEY) {

    console.error(
      'OPENAI_API_KEY is missing'
    );

    return null;
  }

  if (
    !stickerBuffer ||
    !stickerBuffer.length
  ) {
    return null;
  }

  try {

    const actualMime =
      mimeType ||
      'image/webp';

    const base64 =
      stickerBuffer.toString(
        'base64'
      );

    const dataUrl =
      `data:${actualMime};base64,${base64}`;

    const response =
      await axios.post(

        'https://api.openai.com/v1/responses',

        {
          model:
            'gpt-4.1-mini',

          input: [
            {
              role:
                'user',

              content: [
                {
                  type:
                    'input_text',

                  text:
`حلل هذا الاستيكر المرسل في محادثة واتساب.

اكتب وصفًا مختصرًا جدًا لمعناه أو التعبير الذي يوصله.

ركز على:
- هل هو ضحك؟
- تحية؟
- شكر؟
- موافقة؟
- استغراب؟
- حزن؟
- فرح؟
- رفض؟
- أو يحتوي على كلام مكتوب؟

إذا كان فيه كلام عربي أو إنجليزي، اذكر الكلام في الوصف.

لا ترد على صاحب الاستيكر.
فقط صف معنى الاستيكر لكي يستخدمه مساعد آخر للرد.`,
                },

                {
                  type:
                    'input_image',

                  image_url:
                    dataUrl,
                },
              ],
            },
          ],

          max_output_tokens:
            150,
        },

        {
          headers: {
            Authorization:
              `Bearer ${OPENAI_API_KEY}`,

            'Content-Type':
              'application/json',
          },

          timeout:
            60000,

          maxBodyLength:
            Infinity,
        }
      );

    const directText =
      response.data?.output_text;

    if (
      directText &&
      String(directText).trim()
    ) {
      return String(
        directText
      ).trim();
    }

    const output =
      response.data?.output ||
      [];

    for (
      const item
      of output
    ) {

      const content =
        item.content ||
        [];

      for (
        const part
        of content
      ) {

        if (
          part.type === 'output_text' &&
          part.text
        ) {
          return String(
            part.text
          ).trim();
        }
      }
    }

    return null;

  } catch (err) {

    console.error(
      'Sticker analysis error:',
      JSON.stringify(
        err.response?.data ||
          err.message,
        null,
        2
      )
    );

    return null;
  }
}


// =====================================================
// حفظ المحادثة
// =====================================================

async function saveConversation(
  customerPhone,
  role,
  message,
  templateMsgId = null
) {

  try {

    await pool.query(
      `
      INSERT INTO conversations
      (
        customer_phone,
        role,
        message,
        template_msg_id
      )
      VALUES ($1, $2, $3, $4)
      `,
      [
        normalizePhone(
          customerPhone
        ),

        role,

        String(
          message || ''
        ),

        templateMsgId,
      ]
    );

  } catch (err) {

    console.error(
      'Save conversation error:',
      err
    );
  }
}


// =====================================================
// جلب المحادثة
// (البوت يقرأ فقط الرسائل اللي بعد آخر "إيقاف" من العميل)
// =====================================================

async function getConversationHistory(
  customerPhone,
  limit = 20
) {

  try {

    const result =
      await pool.query(
        `
        SELECT
          role,
          message,
          created_at
        FROM conversations
        WHERE customer_phone = $1
          AND id > COALESCE(
            (
              SELECT after_id
              FROM conversation_resets
              WHERE customer_phone = $1
            ),
            0
          )
        ORDER BY created_at DESC, id DESC
        LIMIT $2
        `,
        [
          normalizePhone(
            customerPhone
          ),

          limit,
        ]
      );

    return result.rows
      .reverse()
      .map(
        (row) => ({
          role:
            row.role === 'assistant'
              ? 'assistant'
              : 'user',

          content:
            row.message,
        })
      );

  } catch (err) {

    console.error(
      'Get conversation history error:',
      err
    );

    return [];
  }
}


// =====================================================
// إيقاف المحادثة (العميل يبي يوقف بأي صيغة)
// =====================================================

const STOP_REPLY =
`تم ✅ وقفنا الطلب.

ولو احتجت أي خدمة مستقبلاً، راسلنا في أي وقت وحياك الله 🌹`;


// تنظيف النص عشان نقارن الكلمات بسهولة
function normalizeForStop(
  text
) {

  return convertDigitsToEnglish(text)
    .toLowerCase()
    .replace(/[أإآ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .replace(/ـ/g, '')
    .replace(/[ًٌٍَُِّْ]/g, '')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}


// رسائل لو العميل كتبها لوحدها = إيقاف أكيد
const STOP_EXACT = new Set(
  [
    'ايقاف', 'الايقاف', 'وقف', 'اوقف', 'توقف', 'وقفو', 'وقفوا',
    'انهاء', 'انهي', 'انهيها', 'انهي المحادثه', 'انهاء المحادثه',
    'خروج', 'اخرج', 'اطلع',
    'الغاء', 'الغي', 'الغيه', 'الغيها', 'الغ', 'الغي الطلب', 'الغاء الطلب',
    'كنسل', 'كانسل', 'كنسله',
    'ما ابغي', 'ما ابي', 'مابغي', 'مابي', 'ما ابغاه', 'ما ابغاها', 'ما ابيه', 'ما ابيها',
    'مابغاه', 'مابغاها', 'مابيه', 'مابيها', 'ما ابغي شي', 'ما ابي شي',
    'لا ابغي', 'لا ابي', 'لا ما ابغي', 'لا ما ابي', 'لا شكرا', 'لا مشكور', 'لا يعطيك العافيه',
    'مو مهتم', 'مب مهتم', 'ماني مهتم', 'مش مهتم', 'غير مهتم',
    'كفايه', 'يكفي', 'اتركني', 'خلني', 'سيبني',
    'لا تراسلني', 'لا ترسل', 'لا ترسلون', 'لا ترسل لي',
    'stop', 'cancel', 'end', 'exit', 'quit', 'unsubscribe', 'no thanks', 'not interested',
  ].map(normalizeForStop)
);


// عبارات لو جت في أي مكان في الرسالة = إيقاف أكيد
const STOP_CONTAINS = [
  'لا تراسلني', 'لا تراسلوني', 'لا ترسل لي', 'لا ترسلون لي', 'لا ترسلوا لي',
  'وقف الرسايل', 'وقف الرسائل', 'وقفوا الرسايل', 'وقفوا الرسائل',
  'ايقاف الرسايل', 'ايقاف الرسائل', 'الغاء الاشتراك',
  'ما ابغي شي', 'ما ابي شي', 'ما عاد ابغي', 'ما عاد ابي',
  'مو مهتم', 'مب مهتم', 'ماني مهتم', 'مش مهتم', 'غير مهتم',
  'انهي المحادثه', 'انهاء المحادثه', 'سكر المحادثه',
  'unsubscribe', 'stop messages', 'stop messaging', 'not interested',
].map(normalizeForStop);


function isExplicitStop(
  text
) {

  const t =
    normalizeForStop(text);

  if (!t) {
    return false;
  }

  if (STOP_EXACT.has(t)) {
    return true;
  }

  return STOP_CONTAINS.some(
    (phrase) =>
      t.includes(phrase)
  );
}


// رسالة "ممكن تكون" إيقاف بصيغة ثانية → نسأل الذكاء الاصطناعي
function mightBeStop(
  text
) {

  const t =
    normalizeForStop(text);

  if (!t || t.length > 120) {
    return false;
  }

  const roots = [
    'وقف', 'ايقاف', 'انه', 'خروج', 'الغ', 'كنسل', 'كانسل',
    'مهتم', 'اترك', 'خلني', 'سيبني', 'تراسل', 'ترسل', 'كفايه', 'يكفي',
    'خلاص', 'ازعاج', 'ازعجت', 'stop', 'cancel', 'quit',
  ];

  if (roots.some((r) => t.includes(r))) {
    return true;
  }

  const negation =
    /(^|\s)(ما|مو|مب|لا|ماني|مش|مابي|مابغي)(\s|$)/.test(t);

  const want =
    /(ابي|ابغي|ابغا|ابيه|ابغاه|ابيها|ابغاها|بغيت|اريد|عاوز|عايز)/.test(t);

  return negation && want;
}


// نسأل الذكاء الاصطناعي: العميل يبي يوقف؟ ولا يجاوب على سؤال المعاينة؟ ولا شي ثاني؟
// يرجع: STOP أو VIEWING_ANSWER أو OTHER (أو null لو صار خطأ)
async function classifyIntent(
  text,
  lastBotMessage,
  inViewingSession
) {

  if (!ANTHROPIC_API_KEY) {
    return null;
  }

  const system =
`أنت تصنّف رسالة عميل في محادثة واتساب مع بوت شركة عقارات سعودية.

مهم: في اللهجة السعودية "أوقف على العقار" أو "أبي أوقف عليها" تعني "أزور العقار وأعاينه"، وهذا ليس إيقافًا.

التصنيفات:
STOP = العميل يبي يوقف المحادثة أو يلغي الطلب أو ما عاد يبي يكمل أو يبي يوقف الرسائل (بأي صيغة، حتى لو بأدب أو بعصبية).
VIEWING_ANSWER = العميل يجاوب على سؤال البوت عن موعد المعاينة (يوم، تاريخ، وقت، فترة مثل "العصر" أو "بعد المغرب"، أو صفته مشتري/مكتب).
OTHER = أي شي ثاني (سؤال جديد، طلب تفاصيل، تحية، كلام عن عقار ثاني...).

${inViewingSession ? 'البوت حاليًا في منتصف حجز معاينة مع العميل.' : 'البوت حاليًا مو في حجز معاينة، فلا تستخدم VIEWING_ANSWER.'}

رد بكلمة وحدة فقط: STOP أو VIEWING_ANSWER أو OTHER`;

  try {

    const response =
      await axios.post(

        'https://api.anthropic.com/v1/messages',

        {
          model: INTENT_MODEL,
          max_tokens: 10,
          system,
          messages: [
            {
              role: 'user',
              content:
`آخر رسالة من البوت:
${String(lastBotMessage || '(لا يوجد)').slice(0, 500)}

رسالة العميل:
${String(text || '').slice(0, 500)}`,
            },
          ],
        },

        {
          headers: {
            'Content-Type': 'application/json',
            'x-api-key': ANTHROPIC_API_KEY,
            'anthropic-version': '2023-06-01',
          },
          timeout: 15000,
        }
      );

    const answer =
      (response.data?.content || [])
        .map((b) => b.text || '')
        .join('')
        .toUpperCase();

    if (answer.includes('STOP')) {
      return 'STOP';
    }

    if (answer.includes('VIEWING')) {
      return inViewingSession ? 'VIEWING_ANSWER' : 'OTHER';
    }

    if (answer.includes('OTHER')) {
      return 'OTHER';
    }

    return null;

  } catch (err) {

    console.error(
      'Intent classifier error:',
      JSON.stringify(
        err.response?.data ||
          err.message
      )
    );

    return null;
  }
}


// من الآن، البوت ينسى المحادثة القديمة لهذا العميل
async function markConversationReset(
  customerPhone
) {

  const phone =
    normalizePhone(customerPhone);

  try {

    await pool.query(
      `
      INSERT INTO conversation_resets
      (
        customer_phone,
        after_id,
        reset_at
      )
      VALUES
      (
        $1,
        COALESCE(
          (SELECT MAX(id) FROM conversations WHERE customer_phone = $1),
          0
        ),
        CURRENT_TIMESTAMP
      )
      ON CONFLICT (customer_phone)
      DO UPDATE SET
        after_id = EXCLUDED.after_id,
        reset_at = CURRENT_TIMESTAMP
      `,
      [phone]
    );

  } catch (err) {

    console.error(
      'Mark conversation reset error:',
      err
    );
  }
}


async function handleCustomerStop(
  customerPhone
) {

  console.log(
    `🛑 العميل ${customerPhone} طلب الإيقاف — قفلنا الطلب والمحادثة الجاية تبدأ من جديد`
  );

  await closeViewingSession(
    customerPhone
  );

  await sendWhatsAppText(
    customerPhone,
    STOP_REPLY
  );

  await saveConversation(
    customerPhone,
    'assistant',
    STOP_REPLY
  );

  // لازم بعد حفظ رد الإيقاف، عشان حتى رسالة الإيقاف نفسها ما يقرأها البوت بعدين
  await markConversationReset(
    customerPhone
  );
}


// =====================================================
// Viewing sessions
// =====================================================

async function getViewingSession(
  customerPhone
) {

  try {

    const result =
      await pool.query(
        `
        SELECT *
        FROM viewing_sessions
        WHERE customer_phone = $1
          AND status = 'active'
        LIMIT 1
        `,
        [
          normalizePhone(
            customerPhone
          ),
        ]
      );

    return (
      result.rows[0] ||
      null
    );

  } catch (err) {

    console.error(
      'Get viewing session error:',
      err
    );

    return null;
  }
}


async function startViewingSession(
  customerPhone,
  propertyName
) {

  try {

    const result =
      await pool.query(
        `
        INSERT INTO viewing_sessions
        (
          customer_phone,
          property_name,
          requested_day,
          requested_time,
          customer_type,
          status,
          created_at,
          updated_at
        )
        VALUES
        (
          $1,
          $2,
          NULL,
          NULL,
          NULL,
          'active',
          CURRENT_TIMESTAMP,
          CURRENT_TIMESTAMP
        )

        ON CONFLICT
        (customer_phone)

        DO UPDATE SET
          property_name = EXCLUDED.property_name,
          requested_day = NULL,
          requested_time = NULL,
          customer_type = NULL,
          status = 'active',
          created_at = CURRENT_TIMESTAMP,
          updated_at = CURRENT_TIMESTAMP

        RETURNING *
        `,
        [
          normalizePhone(
            customerPhone
          ),

          propertyName ||
          'العقار الحالي',
        ]
      );

    return (
      result.rows[0] ||
      null
    );

  } catch (err) {

    console.error(
      'Start viewing session error:',
      err
    );

    return null;
  }
}


async function updateViewingSession(
  customerPhone,
  fields = {}
) {

  const updates = [];
  const values = [];
  let index = 1;

  if (fields.propertyName !== undefined) {
    updates.push(`property_name = $${index++}`);
    values.push(fields.propertyName);
  }

  if (fields.day !== undefined) {
    updates.push(`requested_day = $${index++}`);
    values.push(fields.day);
  }

  if (fields.time !== undefined) {
    updates.push(`requested_time = $${index++}`);
    values.push(fields.time);
  }

  if (fields.customerType !== undefined) {
    updates.push(`customer_type = $${index++}`);
    values.push(fields.customerType);
  }

  if (!updates.length) {
    return getViewingSession(
      customerPhone
    );
  }

  updates.push(
    'updated_at = CURRENT_TIMESTAMP'
  );

  values.push(
    normalizePhone(
      customerPhone
    )
  );

  try {

    const result =
      await pool.query(
        `
        UPDATE viewing_sessions
        SET
          ${updates.join(', ')}
        WHERE
          customer_phone =
          $${index}
          AND status = 'active'
        RETURNING *
        `,
        values
      );

    return (
      result.rows[0] ||
      null
    );

  } catch (err) {

    console.error(
      'Update viewing session error:',
      err
    );

    return null;
  }
}


async function closeViewingSession(
  customerPhone
) {

  try {

    await pool.query(
      `
      UPDATE viewing_sessions
      SET
        status = 'completed',
        updated_at = CURRENT_TIMESTAMP
      WHERE customer_phone = $1
        AND status = 'active'
      `,
      [
        normalizePhone(
          customerPhone
        ),
      ]
    );

  } catch (err) {

    console.error(
      'Close viewing session error:',
      err
    );
  }
}


// =====================================================
// حفظ طلب المعاينة
// =====================================================

async function saveViewingRequest(
  request
) {

  try {

    const result =
      await pool.query(
        `
        INSERT INTO viewing_requests
        (
          customer_phone,
          property_name,
          requested_day,
          requested_time,
          customer_type
        )
        VALUES
        ($1, $2, $3, $4, $5)
        RETURNING *
        `,
        [
          normalizePhone(
            request.customerPhone
          ),

          request.propertyName,

          request.day,

          request.time,

          request.customerType,
        ]
      );

    return (
      result.rows[0] ||
      null
    );

  } catch (err) {

    console.error(
      'Save viewing request error:',
      err
    );

    return null;
  }
}


// =====================================================
// إرسال تنبيه لرقم إدارة (للمدير أو لأي رقم إدارة)
// - لو الرقم راسل البوت آخر 24 ساعة: رسالة عادية
// - غير كذا: قالب التنبيه (يوصل دائمًا)
// =====================================================

function cleanTemplateParam(value, max = 300) {

  return String(value || '')
    .replace(/[\r\n\t]+/g, ' — ')
    .replace(/ {2,}/g, ' ')
    .trim()
    .slice(0, max) || '-';
}


async function sendAlertTemplate(
  to,
  alert
) {

  try {

    const response =
      await axios.post(

        `https://graph.facebook.com/v23.0/${PHONE_NUMBER_ID}/messages`,

        {
          messaging_product: 'whatsapp',
          to: normalizePhone(to),
          type: 'template',
          template: {
            name: MANAGER_ALERT_TEMPLATE,
            language: { code: 'ar' },
            components: [
              {
                type: 'body',
                parameters: [
                  { type: 'text', text: cleanTemplateParam(alert.label, 60) },
                  { type: 'text', text: cleanTemplateParam(`+${alert.phone}`, 30) },
                  { type: 'text', text: cleanTemplateParam(alert.details, 500) },
                  { type: 'text', text: `https://wa.me/${alert.phone}` },
                ],
              },
            ],
          },
        },

        {
          headers: {
            Authorization:
              `Bearer ${WHATSAPP_TOKEN}`,
            'Content-Type':
              'application/json',
          },
          timeout: 30000,
        }
      );

    trackMessage(
      response?.data?.messages?.[0]?.id,
      normalizePhone(to),
      MANAGER_ALERT_TEMPLATE
    );

    return { ok: true };

  } catch (err) {

    const details =
      err.response?.data?.error ||
      err.message;

    return {
      ok: false,
      error:
        details?.error_user_msg ||
        details?.message ||
        String(details),
    };
  }
}


async function deliverAlert(
  to,
  alert
) {

  if (isWithin24h(to)) {

    if (await sendWhatsAppText(to, alert.text)) {
      return true;
    }
  }

  const result =
    await sendAlertTemplate(
      to,
      alert
    );

  if (result.ok) {
    return true;
  }

  console.error(
    `❌ قالب التنبيه "${MANAGER_ALERT_TEMPLATE}" ما اشتغل مع ${to}: ${result.error}`
  );

  // آخر محاولة: رسالة عادية (تنجح لو نافذة الـ 24 ساعة مفتوحة فعلاً)
  if (!isWithin24h(to)) {
    return sendWhatsAppText(to, alert.text);
  }

  return false;
}


function alertRecipients(
  exceptPhone = ''
) {

  return [
    ...new Set(
      [
        MANAGER_WHATSAPP_NUMBER,
        ...ADMIN_WHATSAPP_NUMBERS,
      ].filter(Boolean)
    ),
  ].filter(
    (n) =>
      n !== normalizePhone(exceptPhone)
  );
}


// =====================================================
// تنبيه الإدارة بطلب المعاينة
// =====================================================

async function notifyAdminsAboutViewing(
  request
) {

  const details =
`العقار: ${request.propertyName} — اليوم: ${request.day} — الوقت: ${request.time} — الصفة: ${request.customerType}`;

  const text =
`🏠 طلب معاينة جديد

العقار:
${request.propertyName}

العميل:
${request.customerPhone}

اليوم:
${request.day}

الوقت:
${request.time}

الصفة:
${request.customerType}`;

  for (
    const adminPhone
    of alertRecipients()
  ) {

    await deliverAlert(
      adminPhone,
      {
        label: 'طلب معاينة جديد 🏠',
        phone: normalizePhone(request.customerPhone),
        details,
        text,
      }
    );
  }
}


// =====================================================
// التحويل للمدير العام
// kind:
//   question   = البوت ما قدر يجاوب
//   ready      = عميل جاهز للشراء
//   interested = عميل مهتم
// =====================================================

function managerLineForCustomer() {

  return (
`للتواصل المباشر مع المدير العام:
${MANAGER_DISPLAY_NUMBER} 📞`
  );
}


const ALERT_KINDS = {

  question: {
    label: 'عميل يحتاج تواصل 🔔',
    intro: 'البوت ما قدر يجاوب على سؤال العميل.',
    detailsTitle: 'سؤاله',
  },

  ready: {
    label: 'عميل جاهز للشراء 🔥',
    intro: 'العميل طلب الحجز، تواصل معه بأسرع وقت.',
    detailsTitle: 'التفاصيل',
  },

  interested: {
    label: 'عميل مهتم ⭐',
    intro: 'العميل أبدى اهتمام، يفضل التواصل معه.',
    detailsTitle: 'التفاصيل',
  },
};


async function escalateToManager(
  customerPhone,
  question,
  kind = 'question'
) {

  const phone =
    normalizePhone(
      customerPhone
    );

  const type =
    ALERT_KINDS[kind] ||
    ALERT_KINDS.question;

  // منع الإزعاج: تنبيه واحد لنفس العميل ونفس النوع كل 30 دقيقة
  // (تنبيه "جاهز للشراء" يوصل دائمًا)
  const key =
    `${phone}:${kind}`;

  const now =
    Date.now();

  const last =
    lastManagerAlert.get(key) ||
    0;

  if (
    kind !== 'ready' &&
    now - last <
    MANAGER_ALERT_COOLDOWN_MS
  ) {

    console.log(
      `⏳ تم تبليغ المدير عن ${phone} قبل شوي — ما نعيد`
    );

    return;
  }

  const recipients =
    alertRecipients(phone);

  // لو المدير نفسه هو اللي يكلم البوت، ما نبلغه عن نفسه
  if (!recipients.length) {
    return;
  }

  lastManagerAlert.set(
    key,
    now
  );

  const details =
    String(question || '').slice(0, 800);

  const text =
`${type.label}

${type.intro}

رقم العميل:
+${phone}

للتواصل معه مباشرة:
https://wa.me/${phone}

${type.detailsTitle}:
${details}`;

  let anySent = false;

  for (const to of recipients) {

    const ok =
      await deliverAlert(
        to,
        {
          label: type.label,
          phone,
          details,
          text,
        }
      );

    console.log(
      ok
        ? `📨 تم تبليغ ${to} عن العميل ${phone} (${kind})`
        : `❌ ما قدرنا نبلغ ${to} عن العميل ${phone}`
    );

    anySent = anySent || ok;
  }

  try {

    await pool.query(
      `
      INSERT INTO manager_escalations
      (
        customer_phone,
        question,
        manager_notified
      )
      VALUES ($1, $2, $3)
      `,
      [
        phone,
        String(question || ''),
        anySent,
      ]
    );

  } catch (err) {

    console.error(
      'Save manager escalation error:',
      err
    );
  }
}


// =====================================================
// تحويل أي رقم سعودي للصيغة الدولية
// 0551234567 / 551234567 / +966551234567 / 00966551234567 → 966551234567
// =====================================================

function toInternationalSaudi(
  raw
) {

  let n =
    normalizePhone(raw);

  if (n.startsWith('00')) {
    n = n.slice(2);
  }

  if (/^05\d{8}$/.test(n)) {
    return `966${n.slice(1)}`;
  }

  if (/^5\d{8}$/.test(n)) {
    return `966${n}`;
  }

  if (/^9665\d{8}$/.test(n)) {
    return n;
  }

  // أرقام دولية ثانية (مو سعودية)
  if (n.length >= 10 && n.length <= 15 && !n.startsWith('0')) {
    return n;
  }

  return null;
}


function convertDigitsToEnglish(
  text
) {

  return String(text || '')
    .replace(/[٠-٩]/g, (d) => '٠١٢٣٤٥٦٧٨٩'.indexOf(d))
    .replace(/[۰-۹]/g, (d) => '۰۱۲۳۴۵۶۷۸۹'.indexOf(d));
}


// =====================================================
// إرسال قالب واتساب
// =====================================================

async function sendWhatsAppTemplate(
  to,
  template
) {

  const components = [];

  if (template.videoFile) {
    components.push({
      type: 'header',
      parameters: [
        {
          type: 'video',
          video: {
            link:
              `${PUBLIC_BASE_URL}/media/${template.videoFile}`,
          },
        },
      ],
    });
  }

  try {

    const response =
      await axios.post(

        `https://graph.facebook.com/v23.0/${PHONE_NUMBER_ID}/messages`,

        {
          messaging_product: 'whatsapp',
          to: normalizePhone(to),
          type: 'template',
          template: {
            name: template.name,
            language: {
              code: template.language,
            },
            components,
          },
        },

        {
          headers: {
            Authorization:
              `Bearer ${WHATSAPP_TOKEN}`,
            'Content-Type':
              'application/json',
          },
          timeout: 30000,
        }
      );

    // رقم الرسالة عند واتساب (نتابع حالتها لاحقًا على الويب هوك)
    const messageId =
      response?.data?.messages?.[0]?.id ||
      null;

    trackMessage(
      messageId,
      normalizePhone(to),
      template.name
    );

    return { ok: true, id: messageId };

  } catch (err) {

    const details =
      err.response?.data?.error ||
      err.message;

    console.error(
      'WhatsApp send template error:',
      JSON.stringify(details, null, 2)
    );

    return {
      ok: false,
      code: details?.code || null,
      detail: details?.message || null,
      error:
        details?.error_user_msg ||
        details?.message ||
        String(details),
    };
  }
}


// =====================================================
// أوامر الإدارة لإرسال القوالب
// مثال: 102030 رونق 0551234567 0559876543
// =====================================================

function parseAdminCommand(
  text
) {

  if (!ADMIN_REPORT_CODE) {
    return null;
  }

  const value =
    convertDigitsToEnglish(text).trim();

  if (!value.startsWith(ADMIN_REPORT_CODE)) {
    return null;
  }

  const rest =
    value.slice(ADMIN_REPORT_CODE.length).trim();

  if (!rest) {
    return null;
  }

  if (
    rest === 'مساعدة' ||
    rest === 'مساعده' ||
    rest === 'help'
  ) {
    return { type: 'help' };
  }

  const firstWord =
    rest.split(/\s+/)[0];

  const template =
    TEMPLATES[firstWord];

  if (!template) {
    return null;
  }

  return {
    type: 'send_template',
    templateKey: firstWord,
    template,
    numbers: extractNumbers(
      rest.slice(firstWord.length)
    ),
  };
}


function adminHelpText() {

  return (
`📋 أوامر الإدارة

📊 التقرير:
${ADMIN_REPORT_CODE}

📤 إرسال قالب لعميل أو أكثر:
${ADMIN_REPORT_CODE} رونق 0551234567

لأكثر من عميل، اكتب كل رقم في سطر أو بينهم مسافة (حتى ${MAX_NUMBERS_PER_COMMAND} رقم).
الإرسال يتم في الخلفية: رسالة كل ${DEFAULT_SEND_DELAY_SECONDS} ثواني، وبيوصلك ملخص لما ينتهي.

القوالب المتاحة:
${Object.keys(TEMPLATES).join('، ')}`
  );
}


// استخراج الأرقام من نص (كل رقم في سطر، أو أكثر من رقم بينهم مسافة أو فاصلة)
function extractNumbers(text) {

  const value =
    convertDigitsToEnglish(text);

  const numbers = [];

  const lines =
    value
      .split(/[\n,،;؛]+/)
      .map((l) => l.trim())
      .filter(Boolean);

  for (const line of lines) {

    const compact =
      line.replace(/[\s\-()]/g, '');

    const whole =
      /^\+?\d{9,15}$/.test(compact)
        ? toInternationalSaudi(compact)
        : null;

    if (whole) {
      numbers.push(whole);
      continue;
    }

    for (const token of line.split(/\s+/)) {

      const n =
        toInternationalSaudi(token);

      if (n) {
        numbers.push(n);
      }
    }
  }

  return [...new Set(numbers)];
}


// =====================================================
// طابور الإرسال (حملات القوالب)
// الإرسال يتم في الخلفية على السيرفر: رسالة كل X ثانية،
// ويكمل حتى لو قفلت اللوحة أو الصفحة.
// =====================================================

const sleep =
  (ms) =>
    new Promise((resolve) => setTimeout(resolve, ms));

let wakeWorker = null;

// انتظار قابل للإيقاظ: يُستخدم فقط لما الطابور فاضي
function idleWait(ms) {

  return new Promise((resolve) => {

    const timer =
      setTimeout(() => {
        wakeWorker = null;
        resolve();
      }, ms);

    wakeWorker = () => {
      clearTimeout(timer);
      wakeWorker = null;
      resolve();
    };
  });
}


function clampDelaySeconds(value) {

  const n =
    Math.round(Number(value));

  if (!Number.isFinite(n)) {
    return DEFAULT_SEND_DELAY_SECONDS;
  }

  return Math.min(3600, Math.max(1, n));
}


async function createCampaign(
  templateKey,
  numbers,
  options = {}
) {

  const template =
    TEMPLATES[templateKey];

  if (!template) {
    throw new Error('unknown_template');
  }

  const list =
    [...new Set(numbers || [])];

  if (!list.length) {
    throw new Error('no_numbers');
  }

  const delay =
    clampDelaySeconds(
      options.delaySeconds ?? DEFAULT_SEND_DELAY_SECONDS
    );

  const campaign =
    await pool.query(
      `
      INSERT INTO campaigns
      (
        template_key,
        template_name,
        delay_seconds,
        notify_phone
      )
      VALUES ($1, $2, $3, $4)
      RETURNING id
      `,
      [
        templateKey,
        template.name,
        delay,
        options.notifyPhone
          ? normalizePhone(options.notifyPhone)
          : null,
      ]
    );

  const campaignId =
    campaign.rows[0].id;

  await pool.query(
    `
    INSERT INTO template_messages
    (
      campaign_id,
      customer_phone,
      template_key,
      template_name
    )
    SELECT $1::int, phone, $3::text, $4::text
    FROM unnest($2::text[]) AS phone
    `,
    [
      campaignId,
      list,
      templateKey,
      template.name,
    ]
  );

  console.log(
    `🗓️ حملة #${campaignId}: قالب ${template.name} إلى ${list.length} رقم، رسالة كل ${delay} ثانية`
  );

  if (wakeWorker) {
    wakeWorker();
  }

  return {
    id: campaignId,
    total: list.length,
    delaySeconds: delay,
  };
}


async function setCampaignStatus(
  campaignId,
  action
) {

  if (action === 'pause') {

    await pool.query(
      `UPDATE campaigns SET status = 'paused' WHERE id = $1 AND status = 'running'`,
      [campaignId]
    );

  } else if (action === 'resume') {

    await pool.query(
      `UPDATE campaigns SET status = 'running' WHERE id = $1 AND status = 'paused'`,
      [campaignId]
    );

    if (wakeWorker) {
      wakeWorker();
    }

  } else if (action === 'cancel') {

    await pool.query(
      `
      UPDATE campaigns
      SET status = 'cancelled', finished_at = CURRENT_TIMESTAMP
      WHERE id = $1 AND status IN ('running', 'paused')
      `,
      [campaignId]
    );

    await pool.query(
      `UPDATE template_messages SET status = 'cancelled' WHERE campaign_id = $1 AND status = 'queued'`,
      [campaignId]
    );

  } else {

    throw new Error('unknown_action');
  }
}


// نحجز الرسالة التالية في الطابور (حجز واحد فقط حتى لو فيه أكثر من نسخة من السيرفر)
async function claimNextMessage() {

  const result =
    await pool.query(`
      UPDATE template_messages
      SET status = 'sending'
      WHERE id = (
        SELECT tm.id
        FROM template_messages tm
        JOIN campaigns c ON c.id = tm.campaign_id
        WHERE tm.status = 'queued'
          AND c.status = 'running'
        ORDER BY tm.id
        LIMIT 1
        FOR UPDATE OF tm SKIP LOCKED
      )
      AND status = 'queued'
      RETURNING
        id,
        campaign_id,
        customer_phone,
        template_key,
        template_name,
        (
          SELECT delay_seconds
          FROM campaigns
          WHERE id = template_messages.campaign_id
        ) AS delay_seconds
    `);

  return result.rows[0] || null;
}


async function processQueuedMessage(job) {

  const template =
    TEMPLATES[job.template_key];

  if (!template) {

    await pool.query(
      `
      UPDATE template_messages
      SET status = 'failed',
          error_text = $2,
          failed_at = CURRENT_TIMESTAMP
      WHERE id = $1
      `,
      [job.id, 'القالب غير موجود في السيرفر']
    );

    return;
  }

  const result =
    await sendWhatsAppTemplate(
      job.customer_phone,
      template
    );

  if (result.ok) {

    await pool.query(
      `
      UPDATE template_messages
      SET status = 'sent',
          wamid = $2,
          sent_at = CURRENT_TIMESTAMP
      WHERE id = $1
      `,
      [job.id, result.id]
    );

    // نحفظ في محادثة العميل عشان البوت يعرف إنه وصله العرض
    await saveConversation(
      job.customer_phone,
      'assistant',
      template.logText ||
        `[قالب مرسل: ${template.name}]`,
      job.id
    );

    console.log(
      `📤 قالب ${template.name} إلى ${job.customer_phone}: قبلته واتساب`
    );

  } else {

    await pool.query(
      `
      UPDATE template_messages
      SET status = 'failed',
          error_code = $2,
          error_text = $3,
          failed_at = CURRENT_TIMESTAMP
      WHERE id = $1
      `,
      [
        job.id,
        result.code || null,
        [
          result.error,
          result.detail && result.detail !== result.error
            ? result.detail
            : null,
        ]
          .filter(Boolean)
          .join(' — ')
          .slice(0, 500),
      ]
    );

    console.log(
      `❌ قالب ${template.name} إلى ${job.customer_phone}: رفضته واتساب (${result.error})`
    );
  }
}


// لما تخلص رسائل حملة، نعلّمها "اكتملت" ونرسل ملخص لمن طلبها بأمر الواتساب
async function finishCompletedCampaigns() {

  const finished =
    await pool.query(`
      UPDATE campaigns c
      SET status = 'done', finished_at = CURRENT_TIMESTAMP
      WHERE c.status = 'running'
        AND NOT EXISTS (
          SELECT 1
          FROM template_messages tm
          WHERE tm.campaign_id = c.id
            AND tm.status IN ('queued', 'sending')
        )
      RETURNING c.id, c.template_name, c.notify_phone
    `);

  for (const campaign of finished.rows) {

    console.log(
      `✅ انتهت الحملة #${campaign.id}`
    );

    if (!campaign.notify_phone) {
      continue;
    }

    const counts =
      await pool.query(
        `
        SELECT status, COUNT(*)::int AS n
        FROM template_messages
        WHERE campaign_id = $1
        GROUP BY status
        `,
        [campaign.id]
      );

    const n = {};

    for (const row of counts.rows) {
      n[row.status] = row.n;
    }

    const accepted =
      (n.sent || 0) +
      (n.delivered || 0) +
      (n.read || 0);

    await sendWhatsAppText(
      campaign.notify_phone,
      `✅ انتهى إرسال القالب "${campaign.template_name}"\n\nقبلتها واتساب: ${accepted}\nرفضتها واتساب: ${n.failed || 0}\n\nتابع حالة كل رسالة (وصلت / قُرئت) من لوحة التحكم.`
    );
  }
}


async function campaignWorkerLoop() {

  while (true) {

    try {

      const job =
        await claimNextMessage();

      if (!job) {

        await finishCompletedCampaigns();

        await idleWait(3000);

        continue;
      }

      await processQueuedMessage(job);

      await finishCompletedCampaigns();

      await sleep(
        clampDelaySeconds(job.delay_seconds) * 1000
      );

    } catch (err) {

      console.error(
        'Campaign worker error:',
        err
      );

      await sleep(5000);
    }
  }
}


async function startCampaignQueue() {

  // رسائل كانت قيد الإرسال لما توقف السيرفر: ما نعيد إرسالها (حتى ما نكرر الرسالة للعميل)
  const interrupted =
    await pool.query(`
      UPDATE template_messages
      SET status = 'failed',
          error_text = 'توقف السيرفر أثناء إرسال هذه الرسالة، تحقق من العميل قبل إعادة الإرسال',
          failed_at = CURRENT_TIMESTAMP
      WHERE status = 'sending'
      RETURNING id
    `);

  const queued =
    await pool.query(`
      SELECT COUNT(*)::int AS n
      FROM template_messages tm
      JOIN campaigns c ON c.id = tm.campaign_id
      WHERE tm.status = 'queued'
        AND c.status = 'running'
    `);

  console.log(
    `Campaign queue: enabled (${queued.rows[0].n} queued, ${interrupted.rows.length} interrupted)`
  );

  campaignWorkerLoop();
}


async function runAdminSendTemplate(
  adminPhone,
  command
) {

  if (!command.numbers.length) {

    await sendWhatsAppText(
      adminPhone,
      `ما لقيت أرقام في الرسالة ❌\n\nاكتبها كذا:\n${ADMIN_REPORT_CODE} ${command.templateKey} 0551234567`
    );

    return;
  }

  if (command.numbers.length > MAX_NUMBERS_PER_COMMAND) {

    await sendWhatsAppText(
      adminPhone,
      `العدد كبير ❌ أقصى شي ${MAX_NUMBERS_PER_COMMAND} رقم في المرة الوحدة.`
    );

    return;
  }

  await createCampaign(
    command.templateKey,
    command.numbers,
    {
      delaySeconds: DEFAULT_SEND_DELAY_SECONDS,
      notifyPhone: adminPhone,
    }
  );

  const minutes =
    Math.max(
      1,
      Math.round(
        command.numbers.length *
        DEFAULT_SEND_DELAY_SECONDS / 60
      )
    );

  await sendWhatsAppText(
    adminPhone,
    `⏳ تمت جدولة إرسال قالب "${command.templateKey}" إلى ${command.numbers.length} رقم، رسالة كل ${DEFAULT_SEND_DELAY_SECONDS} ثواني (حوالي ${minutes} دقيقة).\n\nيكمل في الخلفية وبيوصلك ملخص لما ينتهي. وتقدر تتابع حالة كل رسالة من لوحة التحكم.`
  );
}


// =====================================================
// معالجة المعاينة
// =====================================================

async function processViewingFlow({
  customerPhone,
  userText,
  history,
  classify,
}) {

  let session =
    await getViewingSession(
      customerPhone
    );

  const hadSessionBefore =
    Boolean(session);

  const newViewingRequest =
    isViewingRequest(
      userText
    );

  // لا يوجد موعد نشط
  // والعميل لم يبدأ معاينة جديدة
  if (
    !session &&
    !newViewingRequest
  ) {
    return null;
  }

  // بدء جلسة جديدة
  if (
    !session &&
    newViewingRequest
  ) {

    const propertyName =
      detectCurrentProperty(
        history,
        userText
      );

    session =
      await startViewingSession(
        customerPhone,
        propertyName
      );

    if (!session) {
      return null;
    }
  }

  // نقرأ الرسالة الحالية فقط.
  const extracted =
    extractViewingData(
      [],
      userText
    );

  const updates = {};

  if (extracted.day) {
    updates.day = extracted.day;
  }

  if (extracted.time) {
    updates.time = extracted.time;
  }

  if (extracted.customerType) {
    updates.customerType = extracted.customerType;
  }

  // العميل في نص حجز قديم، والرسالة ما فيها يوم ولا وقت ولا صفة:
  // نفهم منه: يبي يوقف؟ ولا يجاوب بطريقة ثانية؟ ولا يتكلم في شي ثاني؟
  if (
    hadSessionBefore &&
    !newViewingRequest &&
    !Object.keys(updates).length
  ) {

    const intent =
      (await classify()) ||
      // لو الذكاء الاصطناعي ما رد، نعتبرها جواب (عشان الحجز يتقدم وما يعلق)
      'VIEWING_ANSWER';

    if (intent === 'STOP') {
      return { stop: true };
    }

    if (intent === 'OTHER') {

      console.log(
        `↩️ العميل ${customerPhone} طلع من حجز المعاينة وتكلم في شي ثاني`
      );

      await closeViewingSession(
        customerPhone
      );

      return null;
    }

    // VIEWING_ANSWER: نحط كلامه في أول خانة ناقصة (مثل "العصر" أو "الأسبوع الجاي")
    const answer =
      String(userText).trim().slice(0, 100);

    if (!session.requested_day) {
      updates.day = answer;
    } else if (!session.requested_time) {
      updates.time = answer;
    } else if (!session.customer_type) {
      updates.customerType = answer;
    }
  }

  if (Object.keys(updates).length) {

    const updatedSession =
      await updateViewingSession(
        customerPhone,
        updates
      );

    if (updatedSession) {
      session = updatedSession;
    }
  }

  if (!session.requested_day) {

    return {
      handled: true,
      completed: false,
      reply:
        'أبشر 👍 حدد لي أي يوم حاب توقف على العقار؟',
    };
  }

  if (!session.requested_time) {

    return {
      handled: true,
      completed: false,
      reply:
`تمام 👍 يوم ${session.requested_day}. الساعة كم يناسبك؟`,
    };
  }

  if (!session.customer_type) {

    return {
      handled: true,
      completed: false,
      reply:
        'تمام 👍 هل أنت المشتري ولا مكتب عقاري؟',
    };
  }

  const completedRequest =
    {
      customerPhone:
        normalizePhone(
          customerPhone
        ),

      propertyName:
        session.property_name ||
        'العقار الحالي',

      day:
        session.requested_day,

      time:
        session.requested_time,

      customerType:
        session.customer_type,
    };

  // مهم:
  // نقفل الجلسة قبل الرد النهائي
  // حتى لا ترجع تفتح بعد "السلام عليكم".
  await closeViewingSession(
    customerPhone
  );

  return {
    handled: true,
    completed: true,
    request:
      completedRequest,
    reply:
`تم تسجيل طلب الوقوف على ${completedRequest.propertyName} 👍

اليوم: ${completedRequest.day}
الوقت: ${completedRequest.time}
الصفة: ${completedRequest.customerType}

تواصل على الرقم ${CONTACT_NUMBER} لإكمال التنسيق.`,
  };
}


// =====================================================
// تقارير الإدارة
// =====================================================

function isAdminReportCommand(
  text
) {

  // نحول الأرقام العربية عشان "١٠٢٠٣٠" تشتغل زي "102030"
  const value =
    String(text || '')
      .replace(/[٠-٩]/g, (d) => '٠١٢٣٤٥٦٧٨٩'.indexOf(d))
      .replace(/[۰-۹]/g, (d) => '۰۱۲۳۴۵۶۷۸۹'.indexOf(d))
      .trim();

  if (!ADMIN_REPORT_CODE) {
    return false;
  }

  return (
    value === ADMIN_REPORT_CODE ||
    value === `${ADMIN_REPORT_CODE} تقرير` ||
    value === `${ADMIN_REPORT_CODE} report`
  );
}


async function buildAdminSummary() {

  const [
    conversationResult,
    customerResult,
    viewingResult,
    todayViewingResult,
    escalationResult,
    todayEscalationResult,
  ] =
    await Promise.all([

      pool.query(`
        SELECT COUNT(*)::int AS count
        FROM conversations
      `),

      pool.query(`
        SELECT COUNT(
          DISTINCT customer_phone
        )::int AS count
        FROM conversations
        WHERE role = 'user'
      `),

      pool.query(`
        SELECT COUNT(*)::int AS count
        FROM viewing_requests
      `),

      pool.query(`
        SELECT COUNT(*)::int AS count
        FROM viewing_requests
        WHERE created_at >= CURRENT_DATE
      `),

      pool.query(`
        SELECT COUNT(*)::int AS count
        FROM manager_escalations
      `),

      pool.query(`
        SELECT COUNT(*)::int AS count
        FROM manager_escalations
        WHERE created_at >= CURRENT_DATE
      `),
    ]);

  return (
`📊 تقرير استثمارات طيبة

إجمالي الرسائل المسجلة:
${conversationResult.rows[0]?.count || 0}

عدد العملاء:
${customerResult.rows[0]?.count || 0}

إجمالي طلبات المعاينة:
${viewingResult.rows[0]?.count || 0}

طلبات المعاينة اليوم:
${todayViewingResult.rows[0]?.count || 0}

أسئلة تحولت للمدير (الإجمالي):
${escalationResult.rows[0]?.count || 0}

أسئلة تحولت للمدير اليوم:
${todayEscalationResult.rows[0]?.count || 0}`
  );
}


// =====================================================
// إنشاء Excel
// =====================================================

async function createReportWorkbook() {

  const conversations =
    await pool.query(`
      SELECT
        id,
        customer_phone,
        role,
        message,
        created_at
      FROM conversations
      ORDER BY created_at DESC
    `);

  const viewings =
    await pool.query(`
      SELECT
        id,
        customer_phone,
        property_name,
        requested_day,
        requested_time,
        customer_type,
        created_at
      FROM viewing_requests
      ORDER BY created_at DESC
    `);

  const escalations =
    await pool.query(`
      SELECT
        id,
        customer_phone,
        question,
        manager_notified,
        created_at
      FROM manager_escalations
      ORDER BY created_at DESC
    `);

  const templateMessages =
    await pool.query(`
      SELECT
        id,
        campaign_id,
        customer_phone,
        template_name,
        status,
        error_code,
        error_text,
        queued_at,
        sent_at,
        delivered_at,
        read_at,
        failed_at
      FROM template_messages
      ORDER BY id DESC
    `);

  const workbook =
    XLSX.utils.book_new();

  XLSX.utils.book_append_sheet(
    workbook,
    XLSX.utils.json_to_sheet(conversations.rows),
    'Conversations'
  );

  XLSX.utils.book_append_sheet(
    workbook,
    XLSX.utils.json_to_sheet(viewings.rows),
    'Viewing Requests'
  );

  XLSX.utils.book_append_sheet(
    workbook,
    XLSX.utils.json_to_sheet(escalations.rows),
    'Manager Escalations'
  );

  XLSX.utils.book_append_sheet(
    workbook,
    XLSX.utils.json_to_sheet(templateMessages.rows),
    'Template Messages'
  );

  return XLSX.write(
    workbook,
    {
      type: 'buffer',
      bookType: 'xlsx',
    }
  );
}


// =====================================================
// رفع ملف Excel إلى WhatsApp
// =====================================================

async function uploadWhatsAppDocument(
  buffer,
  filename
) {

  try {

    const form =
      new FormData();

    form.append(
      'messaging_product',
      'whatsapp'
    );

    const blob =
      new Blob(
        [buffer],
        {
          type:
            'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        }
      );

    form.append(
      'file',
      blob,
      filename
    );

    const response =
      await axios.post(

        `https://graph.facebook.com/v23.0/${PHONE_NUMBER_ID}/media`,

        form,

        {
          headers: {
            Authorization:
              `Bearer ${WHATSAPP_TOKEN}`,
          },

          timeout:
            60000,

          maxBodyLength:
            Infinity,

          maxContentLength:
            Infinity,
        }
      );

    return (
      response.data?.id ||
      null
    );

  } catch (err) {

    console.error(
      'Upload WhatsApp document error:',
      JSON.stringify(
        err.response?.data ||
          err.message,
        null,
        2
      )
    );

    return null;
  }
}


// =====================================================
// إرسال ملف واتساب
// =====================================================

async function sendWhatsAppDocument(
  to,
  mediaId,
  filename,
  caption = ''
) {

  try {

    await axios.post(

      `https://graph.facebook.com/v23.0/${PHONE_NUMBER_ID}/messages`,

      {
        messaging_product:
          'whatsapp',

        to:
          normalizePhone(to),

        type:
          'document',

        document: {
          id: mediaId,
          filename,
          caption:
            caption || undefined,
        },
      },

      {
        headers: {
          Authorization:
            `Bearer ${WHATSAPP_TOKEN}`,

          'Content-Type':
            'application/json',
        },

        timeout:
          30000,
      }
    );

    return true;

  } catch (err) {

    console.error(
      'Send WhatsApp document error:',
      JSON.stringify(
        err.response?.data ||
          err.message,
        null,
        2
      )
    );

    return false;
  }
}


// =====================================================
// إرسال تقرير Excel للإدارة
// =====================================================

async function sendAdminExcelReport(
  adminPhone
) {

  try {

    const buffer =
      await createReportWorkbook();

    const filename =
      `taibah-report-${Date.now()}.xlsx`;

    const mediaId =
      await uploadWhatsAppDocument(
        buffer,
        filename
      );

    if (!mediaId) {

      await sendWhatsAppText(
        adminPhone,
        'تعذر إنشاء تقرير Excel حاليًا.'
      );

      return;
    }

    await sendWhatsAppDocument(
      adminPhone,
      mediaId,
      filename,
      '📊 تقرير استثمارات طيبة الكامل'
    );

  } catch (err) {

    console.error(
      'Admin Excel report error:',
      err
    );

    await sendWhatsAppText(
      adminPhone,
      'تعذر إرسال تقرير Excel حاليًا.'
    );
  }
}


// =====================================================
// تحويل رسالة WhatsApp إلى نص قابل للمعالجة
// =====================================================

async function extractIncomingContent(
  message
) {

  if (
    !message ||
    !message.type
  ) {
    return {
      type: 'unsupported',
      text: null,
    };
  }

  // Text
  if (message.type === 'text') {

    return {
      type: 'text',
      text:
        message.text?.body ||
        '',
    };
  }

  // ضغطة زر في قالب (رد سريع)
  if (message.type === 'button') {

    return {
      type: 'button',
      text:
        message.button?.text ||
        message.button?.payload ||
        '',
    };
  }

  // ضغطة زر أو اختيار من قائمة (رسائل تفاعلية)
  if (message.type === 'interactive') {

    return {
      type: 'button',
      text:
        message.interactive?.button_reply?.title ||
        message.interactive?.list_reply?.title ||
        '',
    };
  }

  // Voice / Audio
  if (message.type === 'audio') {

    const mediaId =
      message.audio?.id;

    if (!mediaId) {
      return {
        type: 'audio',
        text: null,
      };
    }

    console.log(
      'Voice message received:',
      mediaId
    );

    const media =
      await downloadWhatsAppMedia(
        mediaId
      );

    if (!media) {
      return {
        type: 'audio',
        text: null,
      };
    }

    const transcription =
      await transcribeAudio(
        media.buffer,
        media.mimeType
      );

    return {
      type: 'audio',
      text: transcription,
    };
  }

  // Sticker
  if (message.type === 'sticker') {

    const mediaId =
      message.sticker?.id;

    if (!mediaId) {
      return {
        type: 'sticker',
        text: null,
        stickerDescription: null,
      };
    }

    console.log(
      'Sticker received:',
      mediaId
    );

    const media =
      await downloadWhatsAppMedia(
        mediaId
      );

    if (!media) {
      return {
        type: 'sticker',
        text: null,
        stickerDescription: null,
      };
    }

    const description =
      await describeSticker(
        media.buffer,
        media.mimeType
      );

    return {
      type: 'sticker',
      text: null,
      stickerDescription: description,
    };
  }

  return {
    type: 'unsupported',
    text: null,
  };
}


// =====================================================
// عقار إعلان التيك توك
// =====================================================

const PROPERTY_TYPE_WORDS = new Set([
  'فيلا', 'فله', 'فلل', 'شقه', 'شقق', 'ارض', 'اراضي',
  'دور', 'ادوار', 'استراحه', 'مزرعه', 'قصر', 'فندق',
  'محطه', 'عماره', 'عمائر', 'عمارات', 'ايجار', 'للايجار',
]);

const GENERIC_INQUIRY_WORDS = new Set([
  'العقار', 'العماره', 'عقار', 'تفاصيل', 'التفاصيل',
  'السعر', 'سعر', 'استفسار', 'اسال', 'سؤال', 'متاح',
  'موجود', 'الموقع', 'موقع', 'كم',
]);


function isFeaturedInquiry(
  text,
  history = []
) {

  // ما نرسله مرتين لنفس العميل
  if (
    history.some(
      (m) =>
        String(m.content || '')
          .includes('عقار إعلان التيك توك')
    )
  ) {
    return false;
  }

  const t =
    normalizeForStop(text);

  if (!t) {
    return false;
  }

  const compact =
    t.replace(/\s/g, '');

  const words =
    t.split(' ');

  // 1) كلام واضح إنه عن العقار اللي في الإعلان
  if (/tik ?tok|تيك ?توك|تيكتوك|تك ?توك/.test(t)) {
    return true;
  }

  if (
    t.includes('اعلان') &&
    /(عقار|عماره|شفت|تفاصيل|سعر|استفسار|اسال|ابي|ابغي|ابغا)/.test(t)
  ) {
    return true;
  }

  if (
    t.includes('عماره') &&
    (
      t.includes('البحر') ||
      t.includes('المسجد الاحمر') ||
      t.includes('جاده')
    )
  ) {
    return true;
  }

  if (compact.includes('1990000')) {
    return true;
  }

  // 2) سؤال عام (بدون نوع عقار) من عميل جديد
  const hasProperties =
    history.some(
      (m) =>
        m.role === 'assistant' &&
        /عرض رقم|مشروع الرونق|\[قالب/.test(
          String(m.content || '')
        )
    );

  if (
    history.length <= 4 &&
    !hasProperties &&
    t.length <= 80 &&
    words.some((w) => GENERIC_INQUIRY_WORDS.has(w)) &&
    !words.some((w) => PROPERTY_TYPE_WORDS.has(w))
  ) {
    return true;
  }

  return false;
}


async function sendFeaturedProperty(
  customerPhone,
  userText
) {

  console.log(
    `📣 العميل ${customerPhone} سأل عن عقار إعلان التيك توك`
  );

  const imageUrl =
    `${PUBLIC_BASE_URL}/media/${FEATURED.imageFile}`;

  let ok =
    await sendWhatsAppImage(
      customerPhone,
      imageUrl,
      FEATURED.caption
    );

  // لو الصورة ما انرسلت، نرسل التفاصيل كنص
  if (!ok) {

    ok =
      await sendWhatsAppText(
        customerPhone,
        FEATURED.caption
      );
  }

  await saveConversation(
    customerPhone,
    'assistant',
    `${FEATURED.marker}\n${FEATURED.caption}`
  );

  await escalateToManager(
    customerPhone,
    `سأل عن عقار إعلان التيك توك (عمارة تجارية في حي البحر، 1,990,000 ريال).\nرسالته: ${userText}`,
    'interested'
  );
}


// =====================================================
// معالجة رسالة عميل واحدة
// =====================================================

async function isBotPaused(phone) {

  try {
    const r = await pool.query(
      'SELECT 1 FROM bot_paused WHERE customer_phone = $1',
      [normalizePhone(phone)]
    );
    return r.rowCount > 0;
  } catch (err) {
    console.error('isBotPaused error:', err.message);
    return false;
  }
}


async function processCustomerMessage(
  message
) {

  const from =
    normalizePhone(
      message.from
    );

  if (!from) {
    return;
  }

  lastInboundAt.set(
    from,
    Date.now()
  );

  const incoming =
    await extractIncomingContent(
      message
    );

  // المدير يطلب التقرير الكامل (زر القالب أو كلمة "تقرير")
  if (await maybeSendLatestReport(from, incoming.text)) {
    return;
  }

  // البوت موقوف لهذا العميل: نحفظ رسالته للمدير في اللوحة ولا نردّ
  if (await isBotPaused(from)) {

    await saveConversation(
      from,
      'user',
      String(incoming.text || '').trim() ||
        `[${incoming.type || message.type || 'رسالة'}]`
    );

    console.log(`Bot paused for ${from}: message saved, no reply`);
    return;
  }

  // Sticker
  if (incoming.type === 'sticker') {

    console.log(
      'Sticker description:',
      incoming.stickerDescription
    );

    const reply =
      await generateStickerReply(
        incoming.stickerDescription
      );

    // نخزن وصف الاستيكر في السجل بدل تخزين binary.
    await saveConversation(
      from,
      'user',
      incoming.stickerDescription
        ? `[Sticker] ${incoming.stickerDescription}`
        : '[Sticker]'
    );

    await sendWhatsAppText(
      from,
      reply
    );

    await saveConversation(
      from,
      'assistant',
      reply
    );

    return;
  }

  // Unsupported
  if (incoming.type === 'unsupported') {

    console.log(
      'Unsupported WhatsApp message:',
      message.type
    );

    return;
  }

  // فشل تحويل الصوت
  if (
    incoming.type === 'audio' &&
    !incoming.text
  ) {

    const reply =
      'ما قدرت أسمع التسجيل بوضوح 🌹 ممكن تعيد إرسال الريكورد أو تكتب لي طلبك؟';

    await sendWhatsAppText(
      from,
      reply
    );

    await saveConversation(
      from,
      'assistant',
      reply
    );

    return;
  }

  const userText =
    String(
      incoming.text ||
      ''
    ).trim();

  if (!userText) {
    return;
  }

  console.log(
    `${incoming.type} from ${from}:`,
    userText
  );

  // =================================================
  // أوامر الإدارة (كلمة السر من أرقام الإدارة فقط)
  // =================================================

  if (
    isAdminPhone(from) &&
    isAdminReportCommand(userText)
  ) {

    console.log(
      `📊 طلب تقرير من الإدارة: ${from}`
    );

    const summary =
      await buildAdminSummary();

    await sendWhatsAppText(
      from,
      summary
    );

    await sendAdminExcelReport(
      from
    );

    return;
  }

  // أوامر الإدارة الثانية (إرسال قوالب / مساعدة)
  if (isAdminPhone(from)) {

    const command =
      parseAdminCommand(userText);

    if (command?.type === 'help') {

      await sendWhatsAppText(
        from,
        adminHelpText()
      );

      return;
    }

    if (command?.type === 'send_template') {

      await runAdminSendTemplate(
        from,
        command
      );

      return;
    }
  }

  // history قبل حفظ الرسالة الحالية
  const history =
    await getConversationHistory(
      from,
      20
    );

  // حفظ الرسالة (الريكورد يتم حفظ النص الناتج منه)
  await saveConversation(
    from,
    'user',
    incoming.type === 'audio'
      ? `[Voice] ${userText}`
      : userText
  );

  // =================================================
  // إيقاف المحادثة (أي صيغة)
  // =================================================

  const activeSession =
    await getViewingSession(
      from
    );

  const lastBotMessage =
    [...history]
      .reverse()
      .find((m) => m.role === 'assistant')
      ?.content || '';

  // نسأل الذكاء الاصطناعي مرة وحدة بس لكل رسالة (ونحفظ الجواب)
  let cachedIntent;

  const classify =
    async () => {

      if (cachedIntent === undefined) {

        cachedIntent =
          await classifyIntent(
            userText,
            lastBotMessage,
            Boolean(activeSession)
          );

        console.log(
          `🧭 فهم نية العميل ${from}: ${cachedIntent || 'غير معروف'}`
        );
      }

      return cachedIntent;
    };

  // 1) كلمة إيقاف واضحة
  if (isExplicitStop(userText)) {

    await handleCustomerStop(
      from
    );

    return;
  }

  // 2) صيغة ممكن تكون إيقاف (وهو مو في حجز معاينة) → نتأكد من الذكاء الاصطناعي
  if (
    !activeSession &&
    !isViewingRequest(userText) &&
    mightBeStop(userText) &&
    (await classify()) === 'STOP'
  ) {

    await handleCustomerStop(
      from
    );

    return;
  }

  // 2.5) عميل يسأل عن العقار اللي في إعلان التيك توك
  if (
    !activeSession &&
    isFeaturedInquiry(userText, history)
  ) {

    await sendFeaturedProperty(
      from,
      userText
    );

    return;
  }

  // نظام المعاينة
  const viewingResult =
    await processViewingFlow({
      customerPhone: from,
      userText,
      history,
      classify,
    });

  // 3) العميل في نص حجز وقال إنه يبي يوقف بصيغة ثانية
  if (viewingResult?.stop) {

    await handleCustomerStop(
      from
    );

    return;
  }

  if (viewingResult?.handled) {

    await sendWhatsAppText(
      from,
      viewingResult.reply
    );

    await saveConversation(
      from,
      'assistant',
      viewingResult.reply
    );

    if (
      viewingResult.completed &&
      viewingResult.request
    ) {

      await saveViewingRequest(
        viewingResult.request
      );

      await notifyAdminsAboutViewing(
        viewingResult.request
      );
    }

    return;
  }

  // =================================================
  // AI reply
  // =================================================

  const result =
    await generateReplyDetailed(
      history,
      userText
    );

  let reply =
    result?.reply;

  if (!reply) {
    return;
  }

  // لو البوت ما عرف يجاوب: نعطي العميل رقم المدير ونبلغ المدير
  if (result.needsManager) {

    console.log(
      `🙋 البوت يحتاج المدير للعميل ${from}`
    );

    reply =
      `${reply}\n\n${managerLineForCustomer()}`;
  }

  // الرد دائمًا Text حتى لو رسالة العميل كانت Voice.
  await sendWhatsAppText(
    from,
    reply
  );

  await saveConversation(
    from,
    'assistant',
    reply
  );

  if (result.needsManager) {

    await escalateToManager(
      from,
      result.managerNote
        ? `${result.managerNote}\n(رسالة العميل: ${userText})`
        : userText,
      result.managerNote
        ? 'ready'
        : 'question'
    );

  } else if (result.interested) {

    await escalateToManager(
      from,
      `رسالة العميل: ${userText}`,
      'interested'
    );
  }
}


// =====================================================
// Webhook POST
// =====================================================

app.post(
  '/webhook',
  async (req, res) => {

    // Meta يحتاج 200 بسرعة. لذلك نرجع الرد أولًا.
    res.sendStatus(
      200
    );

    try {

      const body =
        req.body;

      if (
        body?.object !==
        'whatsapp_business_account'
      ) {
        return;
      }

      const entries =
        body.entry ||
        [];

      for (const entry of entries) {

        const changes =
          entry.changes ||
          [];

        for (const change of changes) {

          const value =
            change.value;

          // حالات التسليم (أُرسلت / وصلت / قُرئت / فشلت)
          const statuses =
            value?.statuses ||
            [];

          for (const status of statuses) {

            try {

              handleStatusUpdate(
                status
              );

              await persistStatus(
                status
              );

            } catch (statusError) {

              console.error(
                'Handle status update error:',
                statusError
              );
            }
          }

          const messages =
            value?.messages ||
            [];

          for (const message of messages) {

            try {

              await processCustomerMessage(
                message
              );

            } catch (messageError) {

              console.error(
                'Process customer message error:',
                messageError
              );
            }
          }
        }
      }

    } catch (err) {

      console.error(
        'Webhook processing error:',
        err
      );
    }
  }
);


// =====================================================
// الداشبورد
// =====================================================

registerDashboard(app, {
  pool,
  normalizePhone,
  toInternationalSaudi,
  TEMPLATES,
  createCampaign,
  setCampaignStatus,
  extractNumbers,
  createReportWorkbook,
  sendText: sendWhatsAppText,
  saveConversation,
  sendReportNow: async (which, customDate) => {
    const today = riyadhDateString();
    let date = which === 'yesterday' ? shiftDate(today, -1) : today;

    if (/^\d{4}-\d{2}-\d{2}$/.test(String(customDate || '')) && customDate <= today) {
      date = customDate;
    }

    return runDailyReport(date, { manual: true });
  },
  password: DASHBOARD_PASSWORD,
  maxNumbersPerCampaign: MAX_NUMBERS_PER_CAMPAIGN,
  defaultDelaySeconds: DEFAULT_SEND_DELAY_SECONDS,
});


// =====================================================
// 404
// =====================================================

app.use(
  (req, res) => {
    res
      .status(404)
      .json({
        error: 'Not found',
      });
  }
);


// =====================================================
// تشغيل السيرفر
// =====================================================

// =====================================================
// التقرير اليومي للمدير (كل يوم 12 بالليل بتوقيت السعودية)
// =====================================================

const DAILY_REPORT_TEMPLATE =
  process.env.DAILY_REPORT_TEMPLATE ||
  'daily_report';

const DASHBOARD_URL =
  process.env.DASHBOARD_URL ||
  'https://taibah-agent-backend.onrender.com/admin';

const REPORT_TOKEN =
  process.env.REPORT_CRON_TOKEN || '';


function riyadhDateString(date = new Date()) {

  // YYYY-MM-DD بتوقيت الرياض
  return new Date(
    date.getTime() + 3 * 60 * 60 * 1000
  ).toISOString().slice(0, 10);
}


function riyadhHour(date = new Date()) {

  return new Date(
    date.getTime() + 3 * 60 * 60 * 1000
  ).getUTCHours();
}


function shiftDate(dateStr, days) {

  const d = new Date(`${dateStr}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}


function arabicDateLabel(dateStr) {

  try {
    return new Date(`${dateStr}T12:00:00Z`).toLocaleDateString(
      'ar-SA-u-ca-gregory-nu-latn',
      {
        timeZone: 'UTC',
        weekday: 'long',
        day: 'numeric',
        month: 'long',
      }
    );
  } catch (e) {
    return dateStr;
  }
}


function shortPhone(p) {

  const n = String(p || '');
  return n.startsWith('966') ? `0${n.slice(3)}` : n;
}


// ملخص سطر واحد لكل عميل (Claude لو متاح، وإلا أول رسائله)
async function summarizeCustomers(items) {

  const fallback = (it) =>
    it.texts.slice(0, 2).join(' / ').slice(0, 140) || '-';

  const out = new Map(
    items.map((it) => [it.phone, fallback(it)])
  );

  if (!ANTHROPIC_API_KEY || !items.length) {
    return out;
  }

  try {

    const payload = items.map((it) => ({
      id: it.phone,
      messages: it.texts.slice(0, 6).map((t) => t.slice(0, 200)),
    }));

    const response = await axios.post(
      'https://api.anthropic.com/v1/messages',
      {
        model: INTENT_MODEL,
        max_tokens: 1800,
        system:
          'لخّص لكل عميل في سطر واحد قصير بالعربي (أقل من 18 كلمة) وش يبي وش قال: نوع العقار، الميزانية، الحي، أو سؤاله. ' +
          'رد JSON فقط بالشكل {"الرقم":"الملخص"} بدون أي كلام ثاني.',
        messages: [
          { role: 'user', content: JSON.stringify(payload) },
        ],
      },
      {
        headers: {
          'Content-Type': 'application/json',
          'x-api-key': ANTHROPIC_API_KEY,
          'anthropic-version': '2023-06-01',
        },
        timeout: 30000,
      }
    );

    const raw = (response.data?.content || [])
      .map((c) => c.text || '')
      .join('');

    const json = JSON.parse(
      raw.slice(raw.indexOf('{'), raw.lastIndexOf('}') + 1)
    );

    for (const [k, v] of Object.entries(json)) {
      if (out.has(k) && String(v || '').trim()) {
        out.set(k, String(v).trim().slice(0, 160));
      }
    }

  } catch (err) {
    console.error('Daily report summary fallback:', err.message);
  }

  return out;
}


async function buildDailyReport(dateStr) {

  const day = `(created_at + INTERVAL '3 hours')::date = $1::date`;

  const msgs = await pool.query(
    `
    SELECT customer_phone, message, created_at
    FROM conversations
    WHERE role = 'user' AND ${day}
    ORDER BY created_at ASC
    `,
    [dateStr]
  );

  const byPhone = new Map();

  for (const r of msgs.rows) {

    const text = String(r.message || '').trim();

    if (!text) continue;

    if (!byPhone.has(r.customer_phone)) {
      byPhone.set(r.customer_phone, []);
    }

    byPhone.get(r.customer_phone).push(text);
  }

  const phones = [...byPhone.keys()];

  const managers = new Set(
    [MANAGER_WHATSAPP_NUMBER, ...ADMIN_WHATSAPP_NUMBERS]
      .filter(Boolean)
      .map(normalizePhone)
  );

  const customerPhones = phones.filter((p) => !managers.has(p));

  let newCount = 0;

  if (customerPhones.length) {

    const prev = await pool.query(
      `
      SELECT DISTINCT customer_phone
      FROM conversations
      WHERE role = 'user'
        AND customer_phone = ANY($1)
        AND (created_at + INTERVAL '3 hours')::date < $2::date
      `,
      [customerPhones, dateStr]
    );

    const old = new Set(prev.rows.map((r) => r.customer_phone));
    newCount = customerPhones.filter((p) => !old.has(p)).length;
  }

  const esc = await pool.query(
    `
    SELECT customer_phone, question
    FROM manager_escalations
    WHERE ${day}
    ORDER BY created_at ASC
    `,
    [dateStr]
  );

  const view = await pool.query(
    `
    SELECT customer_phone, property_name, requested_day, requested_time
    FROM viewing_requests
    WHERE ${day}
    ORDER BY created_at ASC
    `,
    [dateStr]
  );

  const hot = new Map();
  const needs = new Map();

  for (const e of esc.rows) {

    if (String(e.question || '').includes('احجز شراء')) {
      hot.set(e.customer_phone, e.question);
    } else {
      needs.set(e.customer_phone, e.question);
    }
  }

  const viewings = new Map();

  for (const v of view.rows) {
    viewings.set(
      v.customer_phone,
      `${v.property_name || ''} — ${v.requested_day || ''} ${v.requested_time || ''}`.trim()
    );
  }

  const MAX_LIST = 25;

  const summaries = await summarizeCustomers(
    customerPhones.slice(0, MAX_LIST).map((p) => ({
      phone: p,
      texts: byPhone.get(p),
    }))
  );

  const line = (p) =>
    `• ${shortPhone(p)}\n  ${summaries.get(p) || (byPhone.get(p) || [])[0] || '-'}\n  wa.me/${p}`;

  const parts = [];

  parts.push(
`📊 تقرير ${arabicDateLabel(dateStr)}
━━━━━━━━━━━━━━
👥 كلّموا البوت: ${customerPhones.length} عميل (جدد: ${newCount})
🔥 جاهزين للشراء: ${hot.size}
📅 طلبات معاينة: ${viewings.size}
🔔 تحوّلوا لك: ${needs.size}`
  );

  if (!customerPhones.length) {
    parts.push('ما كلّم البوت أحد اليوم.');
  }

  if (hot.size) {
    parts.push(
      '🔥 جاهزين للشراء (تواصل معهم أولاً):\n' +
      [...hot.keys()].map(line).join('\n')
    );
  }

  if (viewings.size) {
    parts.push(
      '📅 طلبوا معاينة:\n' +
      [...viewings.entries()]
        .map(([p, d]) => `• ${shortPhone(p)} — ${d}\n  wa.me/${p}`)
        .join('\n')
    );
  }

  if (needs.size) {
    parts.push(
      '🔔 أسئلة ما قدر البوت يجاوبها:\n' +
      [...needs.entries()]
        .map(([p, q]) => `• ${shortPhone(p)}: ${String(q).slice(0, 120)}\n  wa.me/${p}`)
        .join('\n')
    );
  }

  const special = new Set([...hot.keys(), ...viewings.keys(), ...needs.keys()]);

  const rest = customerPhones
    .filter((p) => !special.has(p))
    .slice(0, MAX_LIST);

  if (rest.length) {
    parts.push(
      '💬 باقي العملاء وش قالوا:\n' + rest.map(line).join('\n')
    );
  }

  if (customerPhones.length > MAX_LIST) {
    parts.push(`وفيه عملاء أكثر، التفاصيل كاملة في اللوحة:\n${DASHBOARD_URL}`);
  }

  return {
    fullText: parts.join('\n\n'),
    stats: {
      total: customerPhones.length,
      fresh: newCount,
      hot: hot.size,
      viewings: viewings.size,
      needs: needs.size,
    },
  };
}


async function sendReportTemplate(to, dateStr, stats) {

  try {

    await axios.post(
      `https://graph.facebook.com/v23.0/${PHONE_NUMBER_ID}/messages`,
      {
        messaging_product: 'whatsapp',
        to: normalizePhone(to),
        type: 'template',
        template: {
          name: DAILY_REPORT_TEMPLATE,
          language: { code: 'ar' },
          components: [
            {
              type: 'body',
              parameters: [
                { type: 'text', text: cleanTemplateParam(arabicDateLabel(dateStr), 40) },
                { type: 'text', text: String(stats.total) },
                { type: 'text', text: String(stats.hot) },
                { type: 'text', text: String(stats.viewings) },
                { type: 'text', text: String(stats.needs) },
              ],
            },
          ],
        },
      },
      {
        headers: {
          Authorization: `Bearer ${WHATSAPP_TOKEN}`,
          'Content-Type': 'application/json',
        },
        timeout: 30000,
      }
    );

    return true;

  } catch (err) {

    console.error(
      `❌ قالب التقرير اليومي "${DAILY_REPORT_TEMPLATE}" ما اشتغل مع ${to}:`,
      err.response?.data?.error?.message || err.message
    );

    return false;
  }
}


async function runDailyReport(dateStr, { force = false, manual = false } = {}) {

  const claim = manual ? { rowCount: 1 } : await pool.query(
    `
    INSERT INTO daily_reports (report_date)
    VALUES ($1::date)
    ON CONFLICT (report_date) DO NOTHING
    RETURNING report_date
    `,
    [dateStr]
  );

  if (!claim.rowCount && !force) {
    return { skipped: true };
  }

  const { fullText, stats } = await buildDailyReport(dateStr);

  if (!manual) {
    await pool.query(
      `UPDATE daily_reports SET full_text = $2, sent_at = NOW() WHERE report_date = $1::date`,
      [dateStr, fullText]
    );
  }

  let delivered = 0;

  for (const to of alertRecipients()) {

    // نافذة 24 ساعة مفتوحة: التقرير كامل نص. غير كده: قالب بالأرقام وزر "التقرير الكامل"
    if (isWithin24h(to) && await sendWhatsAppText(to, fullText)) {
      delivered += 1;
      continue;
    }

    if (await sendReportTemplate(to, dateStr, stats)) {
      delivered += 1;
    }
  }

  console.log(`📊 Daily report ${dateStr}: ${stats.total} customers, delivered to ${delivered}`);

  return { sent: true, delivered, stats, fullText, recipients: alertRecipients().length };
}


// لو المدير ضغط زر "التقرير الكامل" أو كتب "تقرير اليوم"
async function maybeSendLatestReport(from, text) {

  if (!alertRecipients().includes(normalizePhone(from))) {
    return false;
  }

  const t = String(text || '').trim();

  if (
    !t.includes('التقرير الكامل') &&
    !/^(تقرير(\s+اليوم)?|تقرير\s+امس)$/.test(t)
  ) {
    return false;
  }

  try {

    const r = await pool.query(
      `SELECT full_text FROM daily_reports WHERE full_text IS NOT NULL ORDER BY report_date DESC LIMIT 1`
    );

    await sendWhatsAppText(
      from,
      r.rows[0]?.full_text || 'ما فيه تقرير جاهز بعد، يتجهز كل يوم 12 بالليل.'
    );

  } catch (err) {
    console.error('Send latest report error:', err.message);
  }

  return true;
}


let reportTimer = null;

function startDailyReportScheduler() {

  const tick = async () => {

    try {

      const hour = riyadhHour();

      // نرسل بين 12 بالليل و6 الفجر (لو السيرفر كان نايم نلحق الفائت)
      if (hour < 0 || hour >= 6) {
        return;
      }

      await runDailyReport(shiftDate(riyadhDateString(), -1));

    } catch (err) {
      console.error('Daily report error:', err.message);
    }
  };

  reportTimer = setInterval(tick, 60 * 1000);
  setTimeout(tick, 20 * 1000);
}


// رابط احتياطي يوقظ السيرفر (لو الخطة مجانية) ويرسل التقرير: /cron/daily-report?key=...
app.get('/cron/daily-report', async (req, res) => {

  if (!REPORT_TOKEN || req.query.key !== REPORT_TOKEN) {
    return res.status(403).json({ error: 'forbidden' });
  }

  try {

    const date =
      /^\d{4}-\d{2}-\d{2}$/.test(String(req.query.date || ''))
        ? req.query.date
        : shiftDate(riyadhDateString(), -1);

    const result = await runDailyReport(date, { force: req.query.force === '1' });

    res.json(result);

  } catch (err) {
    console.error('Cron daily report error:', err.message);
    res.status(500).json({ error: 'server_error' });
  }
});


async function startServer() {

  try {

    if (!DATABASE_URL) {
      throw new Error(
        'DATABASE_URL is missing'
      );
    }

    await initializeDatabase();

    app.listen(
      PORT,
      () => {

        console.log(
          `Taibah AI Agent running on port ${PORT}`
        );

        console.log(
          'WhatsApp text: enabled'
        );

        console.log(
          `Voice transcription: ${
            OPENAI_API_KEY
              ? 'enabled'
              : 'disabled - OPENAI_API_KEY missing'
          }`
        );

        console.log(
          `Sticker understanding: ${
            OPENAI_API_KEY
              ? 'enabled'
              : 'disabled - OPENAI_API_KEY missing'
          }`
        );

        console.log(
          `Admin report: ${
            ADMIN_REPORT_CODE && ADMIN_WHATSAPP_NUMBERS.length
              ? `enabled (${ADMIN_WHATSAPP_NUMBERS.length} admin numbers)`
              : 'disabled - ADMIN_REPORT_CODE or ADMIN_WHATSAPP_NUMBERS missing'
          }`
        );

        console.log(
          `Manager escalation: ${MANAGER_WHATSAPP_NUMBER} (alert template: ${MANAGER_ALERT_TEMPLATE}, recipients: ${alertRecipients().length})`
        );

        console.log(
          `Featured property: ${FEATURED.imageFile} ${fs.existsSync(path.join(__dirname, FEATURED.imageFile)) ? '(image found)' : '(IMAGE MISSING - upload it to GitHub)'}`
        );

        console.log(
          `Templates: ${Object.keys(TEMPLATES).join(', ')}`
        );

        console.log(
          `Dashboard: ${DASHBOARD_PASSWORD ? 'enabled at /admin' : 'disabled - no password'}`
        );

        console.log(
          'Delivery status tracking: enabled'
        );

        console.log(
          `Stop detection: enabled (intent model: ${ANTHROPIC_API_KEY ? INTENT_MODEL : 'disabled - keywords only'})`
        );

        startDailyReportScheduler();

        console.log(
          `Daily report: enabled at 12:00 AM Riyadh (template: ${DAILY_REPORT_TEMPLATE})`
        );

        startCampaignQueue().catch((err) => {

          console.error(
            'Campaign queue start error:',
            err
          );
        });
      }
    );

  } catch (err) {

    console.error(
      'Server startup error:',
      err
    );

    process.exit(1);
  }
}


startServer();
