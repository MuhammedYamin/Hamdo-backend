import 'dotenv/config';
import { PrismaMariaDb } from '@prisma/adapter-mariadb';
import { PrismaClient } from '../src/generated/prisma/client.js';

const url = process.env.DATABASE_URL;
if (!url) throw new Error('DATABASE_URL missing in .env');

const adapter = new PrismaMariaDb(url);
const prisma = new PrismaClient({ adapter });

// ─────────────────────────────────────────────
// Test articles — multilingual cards + content
//
// Purpose: verify article card rendering across scripts.
//
// Cover images use placehold.co — deterministic, labeled placeholders
// so QA can identify each card at a glance. Colors match Hamdoo brand:
//   - teal  #0f766e  short titles
//   - blue  #1565C0  long titles
//
// Idempotent: upserts by slug. Re-run safely.
// ─────────────────────────────────────────────

const articles = [
  // ─── English short ───
  {
    slug: 'test-en-short-hijrah',
    title: 'The Hijrah',
    subtitle: 'A journey that changed history',
    excerpt: 'The migration from Makkah to Madinah was the turning point of the Muslim ummah.',
    coverImageUrl: 'https://placehold.co/800x600/0f766e/ffffff.png?text=Hijrah',
    readingMinutes: 3,
    categorySlug: 'seerah',
    content: {
      type: 'doc',
      content: [
        {
          type: 'paragraph',
          content: [
            {
              type: 'text',
              text: 'The Hijrah was not merely a physical migration — it was the birth of a community founded on faith, patience, and trust in Allah. The Prophet ﷺ and his companions left behind their homes, their wealth, and their familiar world, not out of defeat, but in obedience to divine guidance. What emerged in Madinah was something the world had never seen before: a society built on brotherhood that transcended tribe, race, and wealth.',
            },
          ],
        },
        {
          type: 'heading',
          attrs: { level: 2 },
          content: [{ type: 'text', text: 'Lessons for today' }],
        },
        {
          type: 'paragraph',
          content: [
            {
              type: 'text',
              text: 'Every Muslim who faces hardship can draw strength from the Hijrah. Sacrifice for the sake of Allah never goes unrewarded, and the darkest nights often precede the brightest dawns.',
            },
          ],
        },
      ],
    },
  },

  // ─── English long (no image — tests truncation + no-cover state) ───
  {
    slug: 'test-en-long-migration-madinah',
    title:
      'The Migration to Madinah: How the Prophet ﷺ Built the First Muslim Community and What It Teaches Us About Faith, Sacrifice, and Unity in Modern Times',
    subtitle: 'Reflections on the greatest journey in Islamic history',
    excerpt:
      'A deep look at the Hijrah — its causes, its challenges, and the timeless principles it established for every generation of believers.',
    coverImageUrl: null,
    readingMinutes: 12,
    categorySlug: 'seerah',
    content: {
      type: 'doc',
      content: [
        {
          type: 'paragraph',
          content: [
            {
              type: 'text',
              text: 'Thirteen years of persecution in Makkah had tested the early Muslims to their limits. Boycotts, torture, and social exile had not broken their faith — but the time had come for a new chapter. When the delegation from Yathrib pledged their allegiance at Aqabah, the foundation was laid for a migration that would reshape the course of human history.',
            },
          ],
        },
        {
          type: 'heading',
          attrs: { level: 2 },
          content: [{ type: 'text', text: 'The planning of a Prophet' }],
        },
        {
          type: 'paragraph',
          content: [
            {
              type: 'text',
              text: 'The Prophet ﷺ did not rush. He prepared, he consulted, he waited for divine permission. The lesson is profound: faith does not mean abandoning effort — it means placing trust in Allah while doing everything within human capability. The cave of Thawr, the careful route, the silence of Abu Bakr — every detail mattered.',
            },
          ],
        },
      ],
    },
  },

  // ─── Kannada short ───
  {
    slug: 'test-kn-short-namaz',
    title: 'ನಮಾಜ್',
    subtitle: 'ಇಸ್ಲಾಮಿನ ಆಧಾರ ಸ್ತಂಭ',
    excerpt: 'ನಮಾಜ್ ಇಸ್ಲಾಮಿನ ಎರಡನೇ ಸ್ತಂಭವಾಗಿದೆ ಮತ್ತು ದಿನಕ್ಕೆ ಐದು ಬಾರಿ ಕಡ್ಡಾಯವಾಗಿದೆ.',
    coverImageUrl: 'https://placehold.co/800x600/0f766e/ffffff.png?text=Namaz',
    readingMinutes: 4,
    categorySlug: 'fiqh',
    content: {
      type: 'doc',
      content: [
        {
          type: 'paragraph',
          content: [
            {
              type: 'text',
              text: 'ಇಸ್ಲಾಮಿನಲ್ಲಿ ನಮಾಜ್ (ಪ್ರಾರ್ಥನೆ) ಒಂದು ಪ್ರಮುಖ ಆಧಾರ ಸ್ತಂಭವಾಗಿದೆ. ಇದು ದಿನಕ್ಕೆ ಐದು ಬಾರಿ ಕಡ್ಡಾಯವಾಗಿದೆ ಮತ್ತು ಪ್ರತಿ ಪ್ರಬುದ್ಧ ಮುಸ್ಲಿಮನ ಮೇಲೆ ವಿಧಿಸಲಾಗಿದೆ. ನಮಾಜ್ ಕೇವಲ ಒಂದು ಆಚರಣೆಯಲ್ಲ — ಇದು ಅಲ್ಲಾಹನೊಂದಿಗೆ ನೇರ ಸಂವಹನದ ಸಾಧನವಾಗಿದೆ.',
            },
          ],
        },
        {
          type: 'heading',
          attrs: { level: 2 },
          content: [{ type: 'text', text: 'ನಮಾಜಿನ ಮಹತ್ವ' }],
        },
        {
          type: 'paragraph',
          content: [
            {
              type: 'text',
              text: 'ನಮಾಜ್ ಮನುಷ್ಯನನ್ನು ಪಾಪಗಳಿಂದ ದೂರವಿಡುತ್ತದೆ ಮತ್ತು ಅವನ ಆತ್ಮವನ್ನು ಶುದ್ಧಗೊಳಿಸುತ್ತದೆ. ದಿನದ ಐದು ನಮಾಜುಗಳು ಒಬ್ಬ ವ್ಯಕ್ತಿಯ ಜೀವನದಲ್ಲಿ ಶಿಸ್ತು, ಸಮಯಪಾಲನೆ ಮತ್ತು ಆಧ್ಯಾತ್ಮಿಕ ಸಂಪರ್ಕವನ್ನು ಬೆಳೆಸುತ್ತವೆ.',
            },
          ],
        },
      ],
    },
  },

  // ─── Kannada long ───
  {
    slug: 'test-kn-long-prophet-lessons',
    title:
      'ಪ್ರವಾದಿ ಮುಹಮ್ಮದ್ (ಸ) ರವರ ಹಿಜ್ರಾ ಪ್ರಯಾಣ: ಇಸ್ಲಾಮಿಕ್ ಇತಿಹಾಸದಲ್ಲಿ ಒಂದು ಮಹತ್ವದ ತಿರುವು ಮತ್ತು ಅದರಿಂದ ನಾವು ಕಲಿಯಬೇಕಾದ ಶಾಶ್ವತ ಪಾಠಗಳು',
    subtitle: 'ಇಸ್ಲಾಮಿಕ್ ಇತಿಹಾಸದ ಮಹಾನ್ ಪ್ರಯಾಣ',
    excerpt:
      'ಮಕ್ಕಾದಿಂದ ಮದೀನಾಕ್ಕೆ ಪ್ರವಾದಿಯವರ ವಲಸೆಯು ಇಸ್ಲಾಮಿನ ಬೆಳವಣಿಗೆಯಲ್ಲಿ ನಿರ್ಣಾಯಕ ಪಾತ್ರ ವಹಿಸಿತು.',
    coverImageUrl: 'https://placehold.co/1200x800/1565C0/ffffff.png?text=Hijrah+KN+Long',
    readingMinutes: 8,
    categorySlug: 'seerah',
    content: {
      type: 'doc',
      content: [
        {
          type: 'paragraph',
          content: [
            {
              type: 'text',
              text: 'ಹಿಜ್ರಾ ಎಂದರೆ ಕೇವಲ ಒಂದು ಸ್ಥಳದಿಂದ ಇನ್ನೊಂದು ಸ್ಥಳಕ್ಕೆ ವಲಸೆ ಹೋಗುವುದು ಎಂದಲ್ಲ. ಇದು ಒಂದು ಹೊಸ ಸಮಾಜದ ಜನನ, ಒಂದು ಹೊಸ ನಾಗರಿಕತೆಯ ಆರಂಭ, ಮತ್ತು ನಂಬಿಕೆಯ ಮೇಲೆ ಆಧಾರಿತವಾದ ಒಂದು ಹೊಸ ಜಗತ್ತಿನ ಸೃಷ್ಟಿ. ಮಕ್ಕಾದಲ್ಲಿ ಹದಿಮೂರು ವರ್ಷಗಳ ಕಷ್ಟಗಳ ನಂತರ, ಅಲ್ಲಾಹನ ಅನುಮತಿಯೊಂದಿಗೆ ಪ್ರವಾದಿ ಮುಹಮ್ಮದ್ (ಸ) ಮತ್ತು ಅವರ ಸಂಗಡಿಗರು ಮದೀನಾಕ್ಕೆ ತೆರಳಿದರು.',
            },
          ],
        },
        {
          type: 'heading',
          attrs: { level: 2 },
          content: [{ type: 'text', text: 'ಹಿಜ್ರಾದ ಪಾಠಗಳು' }],
        },
        {
          type: 'paragraph',
          content: [
            {
              type: 'text',
              text: 'ಹಿಜ್ರಾದಿಂದ ನಾವು ಕಲಿಯುವ ಪ್ರಮುಖ ಪಾಠವೆಂದರೆ ತ್ಯಾಗ ಮತ್ತು ವಿಶ್ವಾಸ. ಅಲ್ಲಾಹನ ಮಾರ್ಗದಲ್ಲಿ ಮಾಡುವ ಪ್ರತಿಯೊಂದು ತ್ಯಾಗವೂ ವ್ಯರ್ಥವಾಗುವುದಿಲ್ಲ. ಕತ್ತಲೆಯ ರಾತ್ರಿಗಳ ನಂತರವೇ ಪ್ರಕಾಶಮಾನವಾದ ಬೆಳಗು ಬರುತ್ತದೆ.',
            },
          ],
        },
      ],
    },
  },

  // ─── Malayalam short ───
  {
    slug: 'test-ml-short-sabr',
    title: 'ക്ഷമ',
    subtitle: 'വിശ്വാസത്തിന്റെ പകുതി',
    excerpt: 'ക്ഷമ ഒരു വിശ്വാസിയുടെ ഏറ്റവും വലിയ ആയുധമാണ്.',
    coverImageUrl: 'https://placehold.co/800x600/0f766e/ffffff.png?text=Sabr',
    readingMinutes: 3,
    categorySlug: 'fiqh',
    content: {
      type: 'doc',
      content: [
        {
          type: 'paragraph',
          content: [
            {
              type: 'text',
              text: 'ഇസ്ലാമിൽ ക്ഷമ (സബർ) ഒരു പ്രധാന സദ്ഗുണമാണ്. ജീവിതത്തിലെ പരീക്ഷണങ്ങളെ അഭിമുഖീകരിക്കുമ്പോൾ ക്ഷമ കൈക്കൊള്ളുന്ന വിശ്വാസിയെ അല്ലാഹു പ്രതിഫലം നൽകുന്നതാണ്. പ്രവാചകൻ (സ) പറഞ്ഞു: "ക്ഷമ വെളിച്ചമാണ്."',
            },
          ],
        },
        {
          type: 'paragraph',
          content: [
            {
              type: 'text',
              text: 'ക്ഷമ എന്നാൽ നിഷ്ക്രിയത്വമല്ല. ഇത് പ്രവർത്തനത്തോടൊപ്പം അല്ലാഹുവിൽ വിശ്വസിക്കുന്നതാണ്. നമ്മുടെ ശ്രമങ്ങൾക്ക് ഫലം നൽകുന്നത് അവനാണ് എന്ന തിരിച്ചറിവാണ് യഥാർത്ഥ ക്ഷമ.',
            },
          ],
        },
      ],
    },
  },

  // ─── Malayalam long ───
  {
    slug: 'test-ml-long-hijra-turning-point',
    title:
      'ഹിജ്റ: ഇസ്ലാമിക ചരിത്രത്തിലെ നിർണായക വഴിത്തിരിവും അതിൽ നിന്ന് നാം പഠിക്കേണ്ട ശാശ്വതമായ പാഠങ്ങളും',
    subtitle: 'ഒരു സമൂഹത്തിന്റെ പിറവി',
    excerpt:
      'മക്കയിൽ നിന്ന് മദീനയിലേക്കുള്ള പ്രവാചകന്റെ യാത്ര ഇസ്ലാമിന്റെ ചരിത്രത്തിൽ വലിയ മാറ്റം കൊണ്ടുവന്നു.',
    coverImageUrl: 'https://placehold.co/800x400/1565C0/ffffff.png?text=Hijra+ML+Long',
    readingMinutes: 9,
    categorySlug: 'seerah',
    content: {
      type: 'doc',
      content: [
        {
          type: 'paragraph',
          content: [
            {
              type: 'text',
              text: 'ഹിജ്റ എന്നത് കേവലം ഒരു സ്ഥലം വിട്ടുപോകൽ മാത്രമായിരുന്നില്ല. അത് ഒരു പുതിയ സമൂഹത്തിന്റെ ജനനമായിരുന്നു. വിശ്വാസത്തിന്റെ അടിത്തറയിൽ പണിത ഒരു നാഗരികതയുടെ തുടക്കമായിരുന്നു. മക്കയിലെ പതിമൂന്ന് വർഷത്തെ പീഡനങ്ങൾക്ക് ശേഷം, അല്ലാഹുവിന്റെ അനുമതിയോടെ പ്രവാചകൻ മുഹമ്മദ് (സ) മദീനയിലേക്ക് പുറപ്പെട്ടു.',
            },
          ],
        },
        {
          type: 'heading',
          attrs: { level: 2 },
          content: [{ type: 'text', text: 'ഹിജ്റയുടെ പാഠങ്ങൾ' }],
        },
        {
          type: 'paragraph',
          content: [
            {
              type: 'text',
              text: 'ഹിജ്റയിൽ നിന്ന് നാം പഠിക്കുന്ന പ്രധാന പാഠം ത്യാഗവും വിശ്വാസവുമാണ്. അല്ലാഹുവിന്റെ മാർഗത്തിൽ ചെയ്യുന്ന ഓരോ ത്യാഗവും വ്യർത്ഥമാകുന്നില്ല. ഇരുട്ടിന്റെ രാത്രികൾക്ക് ശേഷമാണ് പ്രകാശമുള്ള പ്രഭാതം വരുന്നത്.',
            },
          ],
        },
      ],
    },
  },

  // ─── Arabic short ───
  {
    slug: 'test-ar-short-salah',
    title: 'الصلاة',
    subtitle: 'عمود الدين',
    excerpt: 'الصلاة هي الركن الثاني من أركان الإسلام وهي صلة بين العبد وربه.',
    coverImageUrl: 'https://placehold.co/800x600/0f766e/ffffff.png?text=Salah',
    readingMinutes: 4,
    categorySlug: 'fiqh',
    content: {
      type: 'doc',
      content: [
        {
          type: 'paragraph',
          content: [
            {
              type: 'text',
              text: 'الصلاة عمود الدين وهي الركن الثاني من أركان الإسلام. فرضها الله على كل مسلم بالغ عاقل خمس مرات في اليوم. وهي صلة مباشرة بين العبد وربه، يخلو فيها العبد من الدنيا ويلتجئ إلى خالقه.',
            },
          ],
        },
        {
          type: 'ayah',
          attrs: { surah: 'Al-Baqarah', ayah: '45' },
          content: [
            {
              type: 'text',
              text: 'وَاسْتَعِينُوا بِالصَّبْرِ وَالصَّلَاةِ',
            },
          ],
        },
        {
          type: 'paragraph',
          content: [
            {
              type: 'text',
              text: 'تطهر الصلاة النفس من الذنوب وتزرع في الإنسان الانضباط والنظام. قال النبي صلى الله عليه وسلم: "الصلاة نور".',
            },
          ],
        },
      ],
    },
  },

  // ─── Arabic long ───
  {
    slug: 'test-ar-long-hijra-history',
    title:
      'هجرة النبي صلى الله عليه وسلم إلى المدينة المنورة: نقطة التحول الكبرى في تاريخ الإسلام ودروسها الخالدة للأمة الإسلامية جمعاء',
    subtitle: 'رحلة غيّرت وجه التاريخ',
    excerpt:
      'الهجرة النبوية لم تكن مجرد انتقال من مكان إلى آخر، بل كانت تأسيساً لدولة وحضارة جديدة.',
    coverImageUrl: 'https://placehold.co/1200x800/1565C0/ffffff.png?text=Hijra+AR+Long',
    readingMinutes: 10,
    categorySlug: 'seerah',
    content: {
      type: 'doc',
      content: [
        {
          type: 'paragraph',
          content: [
            {
              type: 'text',
              text: 'بعد ثلاثة عشر عاماً من الدعوة في مكة وما لقي فيها النبي صلى الله عليه وسلم وأصحابه من أذى واضطهاد، أذن الله لهم بالهجرة إلى المدينة المنورة. لم تكن الهجرة مجرد انتقال جغرافي، بل كانت تأسيساً لمرحلة جديدة في تاريخ الإسلام.',
            },
          ],
        },
        {
          type: 'heading',
          attrs: { level: 2 },
          content: [{ type: 'text', text: 'دروس الهجرة' }],
        },
        {
          type: 'paragraph',
          content: [
            {
              type: 'text',
              text: 'من أعظم دروس الهجرة أن التخطيط والتوكل لا يتعارضان. أخذ النبي صلى الله عليه وسلم بكل الأسباب المادية من اختيار الرفيق المناسب إلى إخفاء الطريق، مع كمال التوكل على الله. وهذا هو المنهج الذي ينبغي أن يسير عليه المسلم في حياته كلها.',
            },
          ],
        },
      ],
    },
  },

  // ─── Mixed-language ───
  {
    slug: 'test-mixed-all-languages',
    title: 'Hijrah / ಹಿಜ್ರಾ / ഹിജ്റ / الهجرة',
    subtitle: 'One journey, four languages — testing mixed-script rendering',
    excerpt:
      'A single paragraph mixing English, Kannada, Malayalam, and Arabic. Tests bidi text, font fallback, and line-height consistency across scripts.',
    coverImageUrl: 'https://placehold.co/1600x600/0f766e/ffffff.png?text=Mixed+Scripts',
    readingMinutes: 6,
    categorySlug: 'seerah',
    content: {
      type: 'doc',
      content: [
        {
          type: 'paragraph',
          content: [
            {
              type: 'text',
              text: 'The Hijrah was a journey of faith. ಹಿಜ್ರಾ ವಿಶ್ವಾಸದ ಪ್ರಯಾಣವಾಗಿತ್ತು. ഹിജ്റ വിശ്വാസത്തിന്റെ യാത്രയായിരുന്നു. الهجرة كانت رحلة إيمان. When the Prophet ﷺ left Makkah, ಪ್ರವಾದಿ (ಸ) ಮಕ್ಕಾದಿಂದ ಹೊರಟಾಗ, പ്രവാചകൻ മക്ക വിട്ടപ്പോൾ, غادر النبي صلى الله عليه وسلم مكة. The companions sacrificed everything, ಸಂಗಡಿಗರು ಎಲ್ಲವನ್ನೂ ತ್ಯಾಗ ಮಾಡಿದರು, കൂട്ടാളികൾ എല്ലാം ത്യജിച്ചു, ضحى الصحابة بكل شيء. In Madinah, a new society was born — ಮದೀನಾದಲ್ಲಿ ಹೊಸ ಸಮಾಜ ಹುಟ್ಟಿತು — മദീനയിൽ ഒരു പുതിയ സമൂഹം ജനിച്ചു — وفي المدينة وُلد مجتمع جديد. This paragraph tests bidirectional text flow, combining marks, and font fallback across four scripts in a single block.',
            },
          ],
        },
        {
          type: 'paragraph',
          content: [
            {
              type: 'text',
              text: 'Pure Arabic paragraph for RTL verification: بسم الله الرحمن الرحيم. الحمد لله رب العالمين. والصلاة والسلام على أشرف الأنبياء والمرسلين. ثم أما بعد، فإن الهجرة النبوية تمثل نقطة فارقة في تاريخ الأمة الإسلامية، وهي درس خالد لكل جيل.',
            },
          ],
        },
        {
          type: 'paragraph',
          content: [
            {
              type: 'text',
              text: 'Pure Kannada paragraph: ಇಸ್ಲಾಮಿಕ್ ಇತಿಹಾಸದಲ್ಲಿ ಹಿಜ್ರಾ ಒಂದು ಮಹತ್ವದ ಘಟನೆಯಾಗಿದೆ. ಪ್ರವಾದಿ ಮುಹಮ್ಮದ್ (ಸ) ರವರ ಈ ಪ್ರಯಾಣವು ಮುಸ್ಲಿಂ ಸಮುದಾಯದ ಬೆಳವಣಿಗೆಗೆ ಕಾರಣವಾಯಿತು.',
            },
          ],
        },
        {
          type: 'paragraph',
          content: [
            {
              type: 'text',
              text: 'Pure Malayalam paragraph: ഇസ്ലാമിക ചരിത്രത്തിൽ ഹിജ്റ ഒരു നിർണായക സംഭവമാണ്. പ്രവാചകൻ മുഹമ്മദ് (സ) ന്റെ ഈ യാത്ര മുസ്ലിം സമൂഹത്തിന്റെ വളർച്ചയ്ക്ക് കാരണമായി.',
            },
          ],
        },
      ],
    },
  },
];

// ─────────────────────────────────────────────
// Runner
// ─────────────────────────────────────────────

async function main(): Promise<void> {
  console.log('🌱 Seeding test articles...');

  let scholar = await prisma.user.findUnique({
    where: { email: 'ibn-kathir@seed.hamdooapp.local' },
  });

  if (!scholar) {
    scholar = await prisma.user.create({
      data: {
        email: 'ibn-kathir@seed.hamdooapp.local',
        name: 'Ibn Kathir',
        bio: 'Hafiz Ibn Kathir was a renowned muhaddith, historian, and mufassir of the 14th century.',
        provider: 'seed',
        emailVerified: true,
        role: 'SCHOLAR',
        scholarStatus: 'APPROVED',
      },
    });
    console.log('  created scholar Ibn Kathir');
  } else {
    console.log('  reused existing scholar Ibn Kathir');
  }

  const categories = await Promise.all(
    ['seerah', 'fiqh'].map(async (slug) => {
      const existing = await prisma.category.findUnique({ where: { slug } });
      if (existing) return existing;
      const name = slug === 'seerah' ? 'Seerah' : 'Fiqh';
      const arabicName = slug === 'seerah' ? 'السيرة' : 'الفقه';
      return prisma.category.create({
        data: { name, slug, arabicName, order: slug === 'seerah' ? 1 : 2 },
      });
    })
  );

  const seerah = categories.find((c) => c.slug === 'seerah');
  const fiqh = categories.find((c) => c.slug === 'fiqh');
  if (!seerah || !fiqh) throw new Error('Failed to create categories');

  const categoryMap: Record<string, string> = {
    seerah: seerah.id,
    fiqh: fiqh.id,
  };

  for (const a of articles) {
    const categoryId = categoryMap[a.categorySlug];
    if (!categoryId) throw new Error(`Unknown category: ${a.categorySlug}`);

    const data = {
      title: a.title,
      slug: a.slug,
      subtitle: a.subtitle,
      excerpt: a.excerpt,
      categoryId,
      authorId: scholar.id,
      coverImageUrl: a.coverImageUrl,
      readingMinutes: a.readingMinutes,
      status: 'PUBLISHED' as const,
      publishedAt: new Date(),
      contentJson: a.content,
    };

    const existing = await prisma.article.findUnique({ where: { slug: a.slug } });

    if (existing) {
      await prisma.article.update({ where: { slug: a.slug }, data });
      console.log(`  updated  ${a.slug}`);
    } else {
      await prisma.article.create({ data });
      console.log(`  created  ${a.slug}`);
    }
  }

  console.log(`\n✅ Done. ${articles.length} test articles seeded.`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
