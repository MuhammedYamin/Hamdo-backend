import 'dotenv/config';
import { PrismaMariaDb } from '@prisma/adapter-mariadb';
import { PrismaClient } from '../src/generated/prisma/client.js';

const url = process.env.DATABASE_URL;
if (!url) throw new Error('DATABASE_URL missing in .env');

const adapter = new PrismaMariaDb(url);
const prisma = new PrismaClient({ adapter });

async function main() {
  console.log('🌱 Seeding...');

  // Clean previous seed data
  await prisma.like.deleteMany({});
  await prisma.article.deleteMany({});
  await prisma.category.deleteMany({});
  await prisma.author.deleteMany({});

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

  // ─── Author ───
  const author = await prisma.author.create({
    data: {
      name: 'Ibn Kathir',
      slug: 'ibn-kathir',
      bio: 'Hafiz Ibn Kathir was a renowned muhaddith, historian, and mufassir of the 14th century.',
      isVerified: true,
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
      authorId: author.id,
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
      authorId: author.id,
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
