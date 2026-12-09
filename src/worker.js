/**
 * Cloudflare Worker entrypoint for tatsuki-nakamura-portal.
 * Serves static Astro assets via env.ASSETS and implements HTTP content
 * negotiation for `Accept: text/markdown` (Markdown for Agents).
 */

/**
 * Checks whether the request explicitly accepts `text/markdown` with q > 0.
 * Ignores wildcard types (any/any or text/any) so normal browsers receive HTML.
 * @param {Request} request
 * @returns {boolean}
 */
function acceptsMarkdown(request) {
  if (request.method !== "GET" && request.method !== "HEAD") return false;
  const accept = request.headers.get("accept");
  if (!accept) return false;

  for (const part of accept.split(",")) {
    const [rawType, ...params] = part.trim().toLowerCase().split(";");
    if (rawType !== "text/markdown") continue;
    let q = 1;
    for (const p of params) {
      const [k, v] = p.trim().split("=");
      if (k === "q" && v !== undefined) {
        const parsed = Number.parseFloat(v);
        if (!Number.isNaN(parsed)) q = parsed;
      }
    }
    if (q > 0) return true;
  }
  return false;
}

/**
 * Decodes common HTML character references.
 * @param {string} text
 * @returns {string}
 */
function decodeEntities(text) {
  return text
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number.parseInt(n, 10)))
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCodePoint(Number.parseInt(hex, 16)));
}

/**
 * Extracts readable text from an HTML fragment, stripping remaining tags.
 * @param {string} fragment
 * @returns {string}
 */
function stripTags(fragment) {
  return decodeEntities(
    fragment
      .replace(/<br\s*\/?>/gi, "\n")
      .replace(/<[^>]+>/g, " ")
  )
    .replace(/[ \t]+/g, " ")
    .replace(/\s*\n\s*/g, "\n")
    .trim();
}

/**
 * Converts inline HTML elements (links, emphasis, code) to Markdown.
 * @param {string} html
 * @param {string} baseUrl
 * @returns {string}
 */
function convertInline(html, baseUrl) {
  let out = html
    .replace(/<br\s*\/?>/gi, "  \n")
    .replace(/<code[^>]*>([\s\S]*?)<\/code>/gi, (_, code) => `\`${stripTags(code)}\``)
    .replace(/<(?:strong|b)[^>]*>([\s\S]*?)<\/(?:strong|b)>/gi, (_, t) => {
      const inner = stripTags(t);
      return inner ? `**${inner}**` : "";
    })
    .replace(/<(?:em|i)[^>]*>([\s\S]*?)<\/(?:em|i)>/gi, (_, t) => {
      const inner = stripTags(t);
      return inner ? `*${inner}*` : "";
    })
    .replace(/<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi, (_, href, label) => {
      const text = stripTags(label).replace(/\n+/g, " ").trim();
      if (!text) return "";
      let resolved = href;
      try {
        resolved = new URL(href, baseUrl).toString();
      } catch {
        // Keep original href if URL resolution fails
      }
      return `[${text}](${resolved})`;
    });

  return decodeEntities(out.replace(/<[^>]+>/g, ""))
    .replace(/[ \t]{2,}/g, " ")
    .trim();
}

/**
 * Converts an HTML document into clean, structured Markdown.
 * @param {string} html
 * @param {string} requestUrl
 * @returns {string}
 */
function htmlToMarkdown(html, requestUrl) {
  const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const descMatch =
    html.match(/<meta[^>]*name=["']description["'][^>]*content=["']([\s\S]*?)["'][^>]*>/i) ||
    html.match(/<meta[^>]*content=["']([\s\S]*?)["'][^>]*name=["']description["'][^>]*>/i);

  const title = titleMatch ? stripTags(titleMatch[1]) : "";
  const description = descMatch ? decodeEntities(descMatch[1]).trim() : "";

  const mainMatch =
    html.match(/<main\b[^>]*>([\s\S]*?)<\/main>/i) ||
    html.match(/<body\b[^>]*>([\s\S]*?)<\/body>/i);
  let body = mainMatch ? mainMatch[1] : html;

  // Strip non-content / hidden blocks
  body = body
    .replace(/<script\b[\s\S]*?<\/script>/gi, "")
    .replace(/<style\b[\s\S]*?<\/style>/gi, "")
    .replace(/<noscript\b[\s\S]*?<\/noscript>/gi, "")
    .replace(/<template\b[\s\S]*?<\/template>/gi, "")
    .replace(/<svg\b[\s\S]*?<\/svg>/gi, "")
    .replace(/<nav\b[\s\S]*?<\/nav>/gi, "");

  // Convert block-level elements
  body = body
    .replace(/<pre[^>]*>([\s\S]*?)<\/pre>/gi, (_, code) => `\n\n\`\`\`\n${stripTags(code)}\n\`\`\`\n\n`)
    .replace(/<h([1-6])\b[^>]*>([\s\S]*?)<\/h\1>/gi, (_, level, content) => {
      const text = convertInline(content, requestUrl).replace(/\n+/g, " ").trim();
      return text ? `\n\n${"#".repeat(Number(level))} ${text}\n\n` : "";
    })
    .replace(/<blockquote\b[^>]*>([\s\S]*?)<\/blockquote>/gi, (_, content) => {
      const text = convertInline(content, requestUrl);
      if (!text) return "";
      return `\n\n${text.split("\n").map((l) => `> ${l}`).join("\n")}\n\n`;
    })
    .replace(/<li\b[^>]*>([\s\S]*?)<\/li>/gi, (_, content) => {
      const text = convertInline(content, requestUrl).replace(/\n+/g, " ").trim();
      return text ? `\n- ${text}` : "";
    })
    .replace(/<\/(?:ul|ol)>/gi, "\n\n")
    .replace(/<hr\s*\/?>/gi, "\n\n---\n\n")
    .replace(/<(?:p|dt|dd|figcaption)\b[^>]*>([\s\S]*?)<\/(?:p|dt|dd|figcaption)>/gi, (_, content) => {
      const text = convertInline(content, requestUrl);
      return text ? `\n\n${text}\n\n` : "";
    })
    .replace(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi, (_, row) => {
      const cells = [...row.matchAll(/<t[hd]\b[^>]*>([\s\S]*?)<\/t[hd]>/gi)]
        .map((m) => convertInline(m[1], requestUrl).replace(/\n+/g, " ").trim());
      return cells.length ? `\n| ${cells.join(" | ")} |` : "";
    });

  // Remove any remaining tags and normalize whitespace
  const contentText = convertInline(body, requestUrl)
    .replace(/\n{3,}/g, "\n\n")
    .trim();

  const headerLines = [];
  if (title) headerLines.push(`> Source: ${requestUrl}`, `> Title: ${title}`);
  if (description) headerLines.push(`> Description: ${description}`);

  const parts = [];
  if (headerLines.length) parts.push(headerLines.join("\n"));
  if (contentText) parts.push(contentText);

  return `${parts.join("\n\n")}\n`;
}

const API_CATALOG = {
  linkset: [
    {
      anchor: "https://tatsuki-nakamura.com/.well-known/search",
      "service-desc": [
        {
          href: "https://tatsuki-nakamura.com/.well-known/openapi.json",
          type: "application/vnd.oai.openapi+json;version=3.1",
        },
      ],
      "service-doc": [
        {
          href: "https://tatsuki-nakamura.com/research/",
          type: "text/html",
        },
      ],
      status: [
        {
          href: "https://tatsuki-nakamura.com/.well-known/health",
          type: "application/json",
        },
      ],
    },
  ],
};

const OPENAPI_SPEC = {
  openapi: "3.1.0",
  info: {
    title: "Tatsuki Nakamura Research Portal API",
    version: "2.1.1",
    description:
      "Machine-readable discovery endpoints for the Complex Multilayered Abuse (CMA) research portal.",
    contact: {
      name: "Tatsuki Nakamura",
      url: "https://tatsuki-nakamura.com/contact/",
      email: "contact@tatsuki-nakamura.com",
    },
    license: {
      name: "CC BY 4.0",
      url: "https://creativecommons.org/licenses/by/4.0/",
    },
  },
  servers: [{ url: "https://tatsuki-nakamura.com" }],
  paths: {
    "/.well-known/search": {
      get: {
        summary: "Search research portal content for AI agents",
        parameters: [
          {
            name: "q",
            in: "query",
            required: true,
            schema: { type: "string" },
            description: "Keyword or natural-language search query",
          },
        ],
        responses: {
          200: {
            description: "Markdown search results",
            content: {
              "text/markdown": {
                schema: { type: "string" },
              },
            },
          },
        },
      },
    },
    "/.well-known/health": {
      get: {
        summary: "Service health check",
        responses: {
          200: {
            description: "Service operational status",
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    status: { type: "string", example: "ok" },
                    service: { type: "string", example: "tatsuki-nakamura-portal" },
                  },
                  required: ["status", "service"],
                },
              },
            },
          },
        },
      },
    },
  },
};

/**
 * Serves well-known API discovery endpoints (RFC 9727 api-catalog, OpenAPI spec, health).
 * @param {Request} request
 * @returns {Response | null}
 */
function handleWellKnown(request) {
  if (request.method !== "GET" && request.method !== "HEAD") return null;
  const { pathname } = new URL(request.url);

  if (pathname === "/.well-known/api-catalog") {
    const body = request.method === "HEAD" ? null : JSON.stringify(API_CATALOG, null, 2);
    return new Response(body, {
      status: 200,
      headers: {
        "Content-Type": 'application/linkset+json; profile="https://www.rfc-editor.org/info/rfc9727"',
        "Cache-Control": "public, max-age=3600",
      },
    });
  }

  if (pathname === "/.well-known/openapi.json") {
    const body = request.method === "HEAD" ? null : JSON.stringify(OPENAPI_SPEC, null, 2);
    return new Response(body, {
      status: 200,
      headers: {
        "Content-Type": "application/vnd.oai.openapi+json;version=3.1",
        "Cache-Control": "public, max-age=3600",
      },
    });
  }

  if (pathname === "/.well-known/health") {
    const body =
      request.method === "HEAD"
        ? null
        : JSON.stringify({ status: "ok", service: "tatsuki-nakamura-portal" });
    return new Response(body, {
      status: 200,
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "no-store",
      },
    });
  }

  return null;
}

const PERMANENT_REDIRECTS = new Map([
  ["/portal", "/"],
  ["/portal/", "/"],
  ["/portal/framework", "/framework/"],
  ["/portal/framework/", "/framework/"],
  ["/portal/02", "/framework/"],
  ["/portal/02.html", "/framework/"],
  ["/portal/archive", "/research/"],
  ["/portal/archive/", "/research/"],
  ["/portal/06", "/research/"],
  ["/portal/06.html", "/research/"],
  ["/portal/about", "/about/"],
  ["/portal/about/", "/about/"],
  ["/portal/08", "/about/"],
  ["/portal/08.html", "/about/"],
  ["/story", "/about/"],
  ["/story/", "/about/"],
  ["/portal/contact", "/contact/"],
  ["/portal/contact/", "/contact/"],
  ["/portal/09", "/contact/"],
  ["/portal/09.html", "/contact/"],
  ["/portal/support", "/support/"],
  ["/portal/support/", "/support/"],
  ["/portal/14", "/support/"],
  ["/portal/14.html", "/support/"],
  ["/sitemap.xml", "/sitemap-index.xml"],
]);

/**
 * Handles permanent (301) redirects from legacy portal URLs to root-level routes.
 * @param {Request} request
 * @returns {Response | null}
 */
const LAB_API_DEFAULT_ORIGIN = "https://gemini-cloudrun-lab-git-909801399684.asia-northeast2.run.app";
const LAB_ALLOWED_PATHS = new Set(["/health", "/chat", "/summarize", "/cma-analyze"]);

/**
 * Proxies `/api/lab/*` requests to the Cloud Run backend while injecting
 * the server-side `LAB_API_KEY` secret so it is never exposed to browsers.
 * @param {Request} request
 * @param {{ LAB_API_URL?: string, LAB_API_KEY?: string }} env
 * @returns {Promise<Response | null>}
 */
async function handleLabApiProxy(request, env) {
  const url = new URL(request.url);
  if (!url.pathname.startsWith("/api/lab/")) {
    return null;
  }

  const subPath = url.pathname.slice("/api/lab".length);
  if (!LAB_ALLOWED_PATHS.has(subPath)) {
    return new Response(JSON.stringify({ detail: "Not found" }), {
      status: 404,
      headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
    });
  }

  const isHealth = subPath === "/health";
  if ((isHealth && request.method !== "GET") || (!isHealth && request.method !== "POST")) {
    return new Response(JSON.stringify({ detail: "Method not allowed" }), {
      status: 405,
      headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
    });
  }

  const upstreamOrigin = (env.LAB_API_URL || LAB_API_DEFAULT_ORIGIN).replace(/\/+$/, "");
  const headers = new Headers();
  if (!isHealth) {
    headers.set("Content-Type", request.headers.get("content-type") || "application/json");
  }
  if (env.LAB_API_KEY) {
    headers.set("X-API-Key", env.LAB_API_KEY);
  }

  const upstreamRes = await fetch(`${upstreamOrigin}${subPath}`, {
    method: request.method,
    headers,
    body: isHealth ? undefined : await request.arrayBuffer(),
  });

  const bodyText = await upstreamRes.text();
  const contentType = upstreamRes.headers.get("content-type") || "application/json; charset=utf-8";
  return new Response(bodyText, {
    status: upstreamRes.status,
    statusText: upstreamRes.statusText,
    headers: {
      "Content-Type": contentType,
      "Cache-Control": "no-store",
    },
  });
}

function handleRedirects(request) {
  if (request.method !== "GET" && request.method !== "HEAD") return null;
  const url = new URL(request.url);
  const destination = PERMANENT_REDIRECTS.get(url.pathname);
  if (!destination) return null;

  const targetUrl = new URL(destination, url.origin);
  targetUrl.search = url.search;
  return Response.redirect(targetUrl.toString(), 301);
}

export default {
  /**
   * @param {Request} request
   * @param {{ ASSETS: { fetch: (req: Request) => Promise<Response> } }} env
   * @returns {Promise<Response>}
   */
  async fetch(request, env) {
    const redirectResponse = handleRedirects(request);
    if (redirectResponse) {
      return redirectResponse;
    }

    const wellKnownResponse = handleWellKnown(request);
    if (wellKnownResponse) {
      return wellKnownResponse;
    }

    const labApiResponse = await handleLabApiProxy(request, env);
    if (labApiResponse) {
      return labApiResponse;
    }

    const assetResponse = await env.ASSETS.fetch(request);
    const contentType = assetResponse.headers.get("content-type") || "";

    if (!contentType.toLowerCase().includes("text/html")) {
      return assetResponse;
    }

    const headers = new Headers(assetResponse.headers);
    headers.append("Vary", "Accept");
    headers.append("Link", '</.well-known/api-catalog>; rel="api-catalog"');

    if (!acceptsMarkdown(request)) {
      return new Response(assetResponse.body, {
        status: assetResponse.status,
        statusText: assetResponse.statusText,
        headers,
      });
    }

    const html = await assetResponse.text();
    const markdown = htmlToMarkdown(html, request.url);
    const estimatedTokens = Math.max(1, Math.ceil(markdown.length / 4));

    headers.set("Content-Type", "text/markdown; charset=utf-8");
    headers.set("x-markdown-tokens", String(estimatedTokens));
    headers.set("Content-Signal", "ai-train=yes, search=yes, ai-input=yes");
    headers.delete("Content-Length");

    return new Response(request.method === "HEAD" ? null : markdown, {
      status: assetResponse.status,
      statusText: assetResponse.statusText,
      headers,
    });
  },
};
