import { defineCollection } from 'astro:content';
import { glob } from 'astro/loaders';
import { z } from 'astro/zod';

/**
 * Search Console / JSON-LD 対策:
 * +09:00 付きの ISO 8601 形式（例: "2026-12-02T00:00:00+09:00"）を厳密に検証。
 * Date 型へ coerce すると UTC 変換で "+09:00" が欠落するため string のまま保持する。
 * Markdown フロントマターでは YAML の自動 Date 変換を防ぐため必ず引用符で囲む。
 */
const iso8601JstSchema = z
  .string()
  .regex(
    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\+09:00$/,
    'datePublished / dateModified は "+09:00" 付きの ISO 8601 形式（例: "2026-12-02T00:00:00+09:00"）で指定してください。'
  )
  .refine((val) => !Number.isNaN(Date.parse(val)), {
    message: '有効な日付ではありません。',
  });

/**
 * DOI 文字列（例: "10.5281/zenodo.24737914"）
 * URL 形式（https://doi.org/...）の混入を防ぎ、正本表記を統一する。
 */
const doiSchema = z
  .string()
  .regex(
    /^10\.\d{4,9}\/[-._;()/:A-Za-z0-9]+$/,
    'DOI は "10.5281/zenodo.24737914" のようなプレフィックス付きID形式で指定してください（URL 不可）。'
  );

/**
 * バージョン表記（例: "v2.1.1", "v2.1", "v1.0.1"）
 */
const versionSchema = z
  .string()
  .regex(
    /^v\d+\.\d+(?:\.\d+)?$/,
    'version は "v2.1.1" のような形式で指定してください。'
  );

const research = defineCollection({
  loader: glob({
    pattern: '**/*.md',
    base: './src/content/research',
  }),
  schema: z.object({
    // 必須コア項目
    title: z.string().min(1),
    description: z.string().min(1),
    category: z.enum([
      'Theory Definition',
      'Research Architecture',
      'Validation Protocol',
      'Exploratory Paper',
      'Official Terminology',
      'Study Plan',
      'Working Manuscript',
      'Legal & Copyright',
      'Note / Essay',
    ]),
    version: versionSchema.optional(),
    doi: doiSchema.optional(),
    datePublished: iso8601JstSchema,
    dateModified: iso8601JstSchema,

    // 現行 /research/ 表示および段階導入用の補助項目
    categoryBadge: z.string().optional(),
    dateDisplay: z.string().optional(),
    conceptDoi: doiSchema.optional(),
    externalUrl: z.url().optional(),
    internalHref: z.string().startsWith('/').optional(),
    ctaLabel: z.string().optional(),
    isCanonical: z.boolean().default(false),
    hasDetailPage: z.boolean().default(false),
    order: z.number().int().default(100),
    draft: z.boolean().default(false),
  }),
});

export const collections = { research };
