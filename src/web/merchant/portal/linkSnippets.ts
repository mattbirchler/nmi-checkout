/** The one call an integrator makes: a subscription ID in, that subscriber's private link out. */
export function linkSnippets(origin: string, portalId: string) {
  const url = `${origin}/api/portals/${portalId}/links`;
  return {
    curl: `curl -X POST ${url} \\\n  -H "Content-Type: application/json" \\\n  -d '{ "subscriptionId": "1234567890" }'`,
    javascript: `const res = await fetch("${url}", {\n  method: "POST",\n  headers: { "Content-Type": "application/json" },\n  body: JSON.stringify({ subscriptionId: "1234567890" }),\n});\nconst { url } = await res.json();\n// Send your subscriber to url.`,
    python: `import requests\n\nres = requests.post(\n    "${url}",\n    json={"subscriptionId": "1234567890"},\n)\nprint(res.json()["url"])  # Send your subscriber here.`,
  };
}
