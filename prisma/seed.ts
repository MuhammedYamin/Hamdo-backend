import 'dotenv/config';
import { PrismaMariaDb } from '@prisma/adapter-mariadb';
import { PrismaClient } from '../src/generated/prisma/client.js';

const url = process.env.DATABASE_URL;
if (!url) throw new Error('DATABASE_URL missing in .env');

const adapter = new PrismaMariaDb(url);
const prisma = new PrismaClient({ adapter });

// Fixed seed email so re-runs are idempotent — we can identify and
// delete seed users without touching real accounts.
const SEED_SCHOLAR_EMAIL = 'ibn-kathir@seed.hamdooapp.local';

async function main() {
  console.log('🌱 Seeding...');

  // Clean previous seed data
  await prisma.like.deleteMany({});
  await prisma.article.deleteMany({});
  await prisma.category.deleteMany({});
  // Delete only the seed scholar, not real users.
  await prisma.user.deleteMany({ where: { email: SEED_SCHOLAR_EMAIL } });

  // ─── Categories ───
  const seerah = await prisma.category.create({
    data: {
      name: 'Seerah',
      slug: 'seerah',
      arabicName: 'السيرة',
      description: 'The life of Prophet Muhammad ﷺ',
      icon: 'book-open-variant',
      color: '#2E7D32',
      order: 1,
    },
  });

  const fiqh = await prisma.category.create({
    data: {
      name: 'Fiqh',
      slug: 'fiqh',
      arabicName: 'الفقه',
      description: 'Islamic jurisprudence and rulings',
      icon: 'scale-balance',
      color: '#1565C0',
      order: 2,
    },
  });

  // ─── Scholar user ───
  // Author table is gone; scholars are now Users with SCHOLAR role and
  // APPROVED status. No password — seed scholar cannot log in.
  const scholar = await prisma.user.create({
    data: {
      email: SEED_SCHOLAR_EMAIL,
      name: 'Ibn Kathir',
      bio: 'Hafiz Ibn Kathir was a renowned muhaddith, historian, and mufassir of the 14th century.',
      provider: 'seed',
      emailVerified: true,
      role: 'SCHOLAR',
      scholarStatus: 'APPROVED',
    },
  });

  // ─── Articles ───
  await prisma.article.create({
    data: {
      title: 'The Migration to Madinah',
      slug: 'the-migration-to-madinah',
      subtitle: 'The turning point of Islamic history',
      excerpt:
        'The Hijrah was not just a journey — it was the birth of a new community.',
      categoryId: seerah.id,
      authorId: scholar.id,
      readingMinutes: 5,
      status: 'PUBLISHED',
      isFeatured: true,
      publishedAt: new Date(),
      contentJson: {
        type: 'doc',
        content: [
          {
            type: 'paragraph',
            content: [
              {
                type: 'text',
                text: 'The Prophet ﷺ and his companion Abu Bakr left Makkah in secret, seeking refuge from persecution.',
              },
            ],
          },
          {
            type: 'heading',
            attrs: { level: 2 },
            content: [{ type: 'text', text: 'The Cave of Thawr' }],
          },
          {
            type: 'ayah',
            attrs: { surah: 'At-Tawbah', ayah: '40' },
            content: [
              {
                type: 'text',
                text: 'إِلَّا تَنصُرُوهُ فَقَدْ نَصَرَهُ اللَّهُ',
              },
            ],
          },
          {
            type: 'paragraph',
            content: [
              {
                type: 'text',
                text: 'This verse refers to the moment when Abu Bakr feared for the Prophet ﷺ while they hid in the cave, and the Prophet reassured him that Allah was with them.',
              },
            ],
          },
        ],
      },
    },
  });

  await prisma.article.create({
    data: {
      title: 'The Ruling on Praying While Traveling',
      slug: 'ruling-praying-while-traveling',
      subtitle: 'When and how to shorten and combine prayers',
      excerpt:
        'Islam provides ease for the traveler. Here is how the four madhabs approach it.',
      categoryId: fiqh.id,
      authorId: scholar.id,
      readingMinutes: 4,
      status: 'PUBLISHED',
      publishedAt: new Date(),
      contentJson: {
        type: 'doc',
        content: [
          {
            type: 'paragraph',
            content: [
              {
                type: 'text',
                text: 'Islamic law permits travelers to shorten the four-unit prayers to two units.',
              },
            ],
          },
        ],
      },
    },
  });

  await prisma.article.create({
    data: {
      title: 'Test Arcticle',
      slug: 'test-dummy',
      subtitle: 'When and how to shorten and combine prayers',
      excerpt:
        'Islam provides ease for the traveler. Here is how the four madhabs approach it.',
      categoryId: fiqh.id,
      authorId: scholar.id,
      readingMinutes: 4,
      status: 'PUBLISHED',
      publishedAt: new Date(),
      contentJson: {
        type: 'doc',
        content: [
          {
            type: 'paragraph',
            content: [
              {
                type: 'text',
                text: `Lorem ipsum dolor sit amet, consectetur adipiscing elit. Sed do eiusmod tempor incididunt ut labore et dolore magna aliqua. When discussing the rulings of prayer (صلاة المسافر), scholars note that flexibility is key. For example, text inside English like ಈ ಒಂದು ಉದಾಹರಣೆ kannada sentence here can test inline font switching directly in the middle of a paragraph. Ut enim ad minim veniam, quis nostrud exercitation ullamco laboris nisi ut aliquip ex ea commodo consequat. Duis aute irure dolor in reprehenderit in voluptate velit esse cillum dolore eu fugiat nulla pariatur.

إن الحمد لله نحمده ونستعينه ونستغفره، ونعوذ بالله من شرور أنفسنا ومن سيئات أعمالنا. The quick brown fox jumps over the lazy dog and tests standard LTR text mixed inside Arabic script. من يهده الله فلا مضل له ومن يضلل فلا هادي له. Ayrıca ಕನ್ನಡ ಭಾಷೆಯ ಪಠ್ಯವನ್ನು ಇಲ್ಲಿ ಸೇರಿಸಲಾಗಿದೆ เพื่อให้แน่ใจว่าระบบสามารถแสดงผลภาษาต่าง ๆ ได้อย่างถูกต้อง. وأشهد أن لا إله إلا الله وحده لا شريك له، وأشهد أن محمدًا عبده ورسوله.

ಇದು ಪರೀಕ್ಷಾರ್ಥ ಪಠ್ಯವಾಗಿದೆ (Dummy Text). ಈ ಪಠ್ಯವನ್ನು UI ರೇಂಡರಿಂಗ್ ಪರೀಕ್ಷಿಸಲು ಬಳಸಲಾಗುತ್ತಿದೆ. Shortening prayer is called قصر الصلاة in Arabic terminology, and combining it is known as جمع الصلاة in jurisprudence. ವಿವಿಧ ಭಾಷೆಗಳ ಮಿಶ್ರಣವು ನಿಮ್ಮ ಅಪ್ಲಿಕೇಶನ್‌ನಲ್ಲಿ BIDI (Bidirectional Text) ಮತ್ತು Typography ಸರಿಯಾಗಿ ಕೆಲಸ ಮಾಡುತ್ತಿದೆಯೇ ಎಂದು ಖಚಿತಪಡಿಸಿಕೊಳ್ಳಲು ಸಹಾಯ ಮಾಡುತ್ತದೆ. Lorem ipsum translation should handle full multilingual UTF-8 strings cleanly without crashing line heights or layout bounds.

Section 2: Comprehensive Multi-Script Stress Test — Testing paragraphs with longer content sequences:

1. English Block with Arabic/Kannada inline phrases:
The concept of hardship (المشقة تجلب التيسير) plays a pivotal role in legal concessions. Travelers across long distances, including modern journeys like ವಿಮಾನ ಅಥವಾ ರೈಲು ಪ್ರಯಾಣ, are granted specific exemptions. Standard English prose continues here to ensure that paragraph width, line wrapping, line height, and font fallback mechanisms are thoroughly exercised across wide-screen and mobile viewport dimensions.

2. Arabic Block with English/Kannada inline phrases:
المسافر الذي يقطع مسافة القصر (which is approximately 81 kilometers or 50 miles) يجوز له أداء الصلاة مقصورة. وهذا يطبق في ಎಲ್ಲಾ ನಾಲ್ಕು ಮದ್ಹಬ್‌ಗಳು (الحنفية والمالكية والشافعية والحنابلة) مع وجود بعض الاختلافات الفقهية الدقيقة في تفاصيل المسيرة والشروط. يجب اختبار كيفية تعامل النصوص العربية ذات الاتجاه من اليمين إلى اليسار (RTL) مع العلامات والترقيم ونقاط النهاية عند مزجها مع اللغات الأخرى.

3. Kannada Block with English/Arabic inline phrases:
ಪ್ರಯಾಣಿಕರು ತಮ್ಮ ಪ್ರಾರ್ಥನೆಗಳನ್ನು ಸಂಕ್ಷಿಪ್ತಗೊಳಿಸಲು (Shortening Prayers) ಮತ್ತು ಸಂಯೋಜಿಸಲು (Combining Prayers) ಇಸ್ಲಾಮಿಕ್ ಶರಿಯಾದಲ್ಲಿ ಸ್ಪಷ್ಟ ನಿಯಮಗಳಿವೆ. الظهر والعصر ಮತ್ತು المغرب والعشاء ಪ್ರಾರ್ಥನೆಗಳನ್ನು ಒಟ್ಟಿಗೆ ಓದಲು ಅವಕಾಶವಿದೆ. ಈ ಪಠ್ಯವು UI ನಲ್ಲಿ ಫಾಂಟ್ ಗಾತ್ರ, ಲೈನ್ ಸ್ಪೇಸಿಂಗ್ (Line height) ಮತ್ತು Character Encoding ಅನ್ನು ಸರಿಯಾಗಿ ಪರಿಶೀಲಿಸಲು ಸಹಾಯ ಮಾಡುತ್ತದೆ. End of stress text chunk for rich text content testing.`,
              },
            ],
          },
        ],
      },
    },
  });

  console.log('✅ Seed complete');
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
