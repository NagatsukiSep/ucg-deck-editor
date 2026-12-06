import { NextApiRequest, NextApiResponse } from "next";
import sharp from "sharp";
import { cardImage, isCardImageUrl } from "@/server/card-images";
import path from "path";

interface ImageInput {
  imagePath: string;
  count: number; // カードの枚数
  isScene: boolean; // シーンカードかどうか
}

const MAX_DECK_CARDS = 50;
const IMAGE_BATCH_SIZE = 4;

function isImageInput(value: unknown): value is ImageInput {
  if (!value || typeof value !== "object") return false;
  const { imagePath, count, isScene } = value as Partial<ImageInput>;
  return isCardImageUrl(imagePath) && typeof isScene === "boolean"
    && typeof count === "number" && Number.isInteger(count) && count >= 1 && count <= MAX_DECK_CARDS;
}

const BG_WIDTH = 1024;
const BG_HEIGHT = 512;
const PADDING = 24;

function cardsPerColumn(cardCount: number): number {
  if (cardCount <= 4)
    return 1;
  else if (cardCount <= 12)
    return 2;
  else if (cardCount <= 24)
    return 3;
  else if (cardCount <= 48)
    return 4;
  else
    return 5;
}

function cardSize(cardCount: number): { width: number, height: number } {
  const heightTmp = Math.floor((BG_HEIGHT - PADDING * 2) / cardsPerColumn(cardCount));
  const widthTmp = Math.floor(heightTmp * 143 / 200);
  // カードの幅が背景の幅を超える場合、幅を調整
  if (widthTmp * Math.ceil(cardCount / cardsPerColumn(cardCount)) + PADDING * 2 > BG_WIDTH) {
    const width = Math.floor((BG_WIDTH - PADDING * 2) / (Math.ceil(cardCount / cardsPerColumn(cardCount))));
    const height = Math.floor(width * 200 / 143);
    return {
      width: width,
      height: height
    };
  } else {
    return {
      width: widthTmp,
      height: heightTmp
    };
  }
}

export default async function handler(
  req: NextApiRequest,
  res: NextApiResponse
) {
  if (req.method !== "POST") {
    return res.status(405).json({ error: "Method not allowed" });
  }

  const images: unknown = req.body?.images;

  if (!Array.isArray(images) || images.length === 0 || images.length > MAX_DECK_CARDS
      || !images.every(isImageInput)
      || images.reduce((total, image) => total + image.count, 0) > MAX_DECK_CARDS) {
    return res.status(400).json({ error: "Invalid request data" });
  }

  try {
    const CARD_WIDTH = 2 * Math.floor(cardSize(images.length).width / 2);
    const CARD_HEIGHT = 2 * Math.floor(cardSize(images.length).height / 2);
    const row = Math.ceil(images.length / cardsPerColumn(images.length));

    const COUNT_WIDTH = 32;
    const cardWithText: Buffer[] = [];
    for (let i = 0; i < images.length; i += IMAGE_BATCH_SIZE) {
      const batch = images.slice(i, i + IMAGE_BATCH_SIZE);
      const rendered = await Promise.all(batch.map(async ({ imagePath, count, isScene }) => {
        const image = await sharp(await cardImage(imagePath), {limitInputPixels:25_000_000})
          .rotate(isScene ? 90 : 0)
          .resize(CARD_WIDTH, CARD_HEIGHT)
          .toBuffer();
        const overlay = await sharp(path.join(process.cwd(), "public/count_image", `${count}.png`))
          .resize(COUNT_WIDTH, COUNT_WIDTH)
          .toBuffer();

        return sharp(image)
          .composite([{ input: overlay, top: CARD_HEIGHT - COUNT_WIDTH - 5, left: CARD_WIDTH - COUNT_WIDTH - 5 }])
          .toBuffer();
      }));
      cardWithText.push(...rendered);
    }

    // 背景画像サイズを計算
    const rows = Math.ceil(images.length / row);

    // カードを配置する位置を計算
    const compositeData = cardWithText.map((buffer, index) => {
      const x = (index % row) * CARD_WIDTH;
      const y = Math.floor(index / row) * CARD_HEIGHT;
      return { input: buffer, left: x + (BG_WIDTH - CARD_WIDTH * row) / 2, top: y + (BG_HEIGHT - CARD_HEIGHT * rows) / 2 };
    });

    // 背景画像を作成し、カードを配置
    const collageBuffer = await sharp({
      create: {
        width: BG_WIDTH,
        height: BG_HEIGHT,
        channels: 3, // RGB
        background: { r: 255, g: 255, b: 255 }, // 白背景
      },
    })
      .composite(compositeData)
      .png()
      .toBuffer();

    res.setHeader("Content-Type", "image/png");
    res.send(collageBuffer);
  } catch (error) {
    console.error("Error processing images:", error);
    res.status(500).json({ error: "Failed to generate collage" });
  }
}

