/**
 * RAG-003: Strip base64 images, CSS, scripts from HTML chapter files.
 * Outputs clean HTML to data/processed/R1/curriculum/.
 */
import fs from "node:fs";
import path from "node:path";
import * as cheerio from "cheerio";
import { CURRICULUM_RAW_DIR, CURRICULUM_PROCESSED_DIR } from "./config";

function stripBase64FromHtml(html: string): string {
  const $ = cheerio.load(html);

  // Remove all <style> tags (contain base64 images as CSS custom properties)
  $("style").remove();

  // Remove all <link> tags (external stylesheets)
  $("link").remove();

  // Remove all <script> tags
  $("script").remove();

  // Remove <img> tags with base64 src, but keep alt text as context
  $("img").each((_, el) => {
    const src = $(el).attr("src") || "";
    if (src.startsWith("data:")) {
      const alt = $(el).attr("alt");
      if (alt) {
        $(el).replaceWith(`[Bilde: ${alt}]`);
      } else {
        $(el).remove();
      }
    }
  });

  // Remove any remaining inline style attributes that contain base64
  $("[style]").each((_, el) => {
    const style = $(el).attr("style") || "";
    if (style.includes("data:image") || style.includes("data:font")) {
      $(el).removeAttr("style");
    }
  });

  // Remove meta tags (not useful for content)
  $("meta").remove();

  // Remove any SVG elements with embedded data
  $("svg").each((_, el) => {
    const svgHtml = $.html(el);
    if (svgHtml.includes("base64")) {
      $(el).remove();
    }
  });

  return $.html();
}

export async function stripHtml(): Promise<void> {
  // Ensure output directory exists
  fs.mkdirSync(CURRICULUM_PROCESSED_DIR, { recursive: true });

  const files = fs
    .readdirSync(CURRICULUM_RAW_DIR)
    .filter((f) => f.startsWith("R1_Kap") && f.endsWith(".html"))
    .sort();

  console.log(`\n--- Strip HTML (${files.length} files) ---`);

  for (const file of files) {
    const inputPath = path.join(CURRICULUM_RAW_DIR, file);
    const outputName = file.replace(".html", "_clean.html");
    const outputPath = path.join(CURRICULUM_PROCESSED_DIR, outputName);

    const rawHtml = fs.readFileSync(inputPath, "utf-8");
    const cleanHtml = stripBase64FromHtml(rawHtml);

    fs.writeFileSync(outputPath, cleanHtml, "utf-8");

    const rawSize = rawHtml.length;
    const cleanSize = cleanHtml.length;
    const reduction = ((1 - cleanSize / rawSize) * 100).toFixed(1);

    console.log(
      `  ${file}: ${(rawSize / 1024).toFixed(0)}KB → ${(cleanSize / 1024).toFixed(0)}KB (${reduction}% reduction)`
    );
  }

  // Verify no base64 remains
  const outputFiles = fs
    .readdirSync(CURRICULUM_PROCESSED_DIR)
    .filter((f) => f.endsWith("_clean.html"));

  for (const file of outputFiles) {
    const content = fs.readFileSync(
      path.join(CURRICULUM_PROCESSED_DIR, file),
      "utf-8"
    );
    if (content.includes("data:image") || content.includes("data:font")) {
      console.warn(`  WARNING: ${file} still contains base64 data URIs!`);
    }
  }

  console.log(`  ✓ ${outputFiles.length} clean HTML files written`);
}

// Run directly
if (import.meta.url === `file://${process.argv[1]}`) {
  stripHtml().catch((err) => {
    console.error("Strip HTML failed:", err);
    process.exit(1);
  });
}
