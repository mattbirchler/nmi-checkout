// Posts the four sample checkouts to a running server and prints their links.
// Start the server first (bun run dev), then run: bun run seed
import { TEMPLATES } from "../src/shared/templates";

const base = process.env.BASE_URL ?? `http://localhost:${process.env.PORT ?? 3000}`;

for (const template of TEMPLATES) {
  let res: Response;
  try {
    res = await fetch(`${base}/api/checkouts`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...(template.config as object), name: template.label }),
    });
  } catch {
    console.error(`Could not reach ${base}. Start the server with "bun run dev" first.`);
    process.exit(1);
  }
  const data = await res.json() as { url?: string };
  if (!res.ok) {
    console.error(template.label, data);
    process.exit(1);
  }
  console.log(`${template.label.padEnd(18)} ${data.url}`);
}
