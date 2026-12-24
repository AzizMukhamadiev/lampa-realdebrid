/**
 * Lampa Real-Debrid API relay
 * Deploy as a Cloudflare Worker. No Real-Debrid tokens are stored here.
 */
const RD_ORIGIN = "https://api.real-debrid.com";
const ALLOWED = [
  /^\/oauth\/v2\/(device\/code|device\/credentials|token)$/,
  /^\/rest\/1\.0\/user$/,
  /^\/rest\/1\.0\/torrents$/,
  /^\/rest\/1\.0\/torrents\/addMagnet$/,
  /^\/rest\/1\.0\/torrents\/info\/[A-Za-z0-9_-]+$/,
  /^\/rest\/1\.0\/torrents\/selectFiles\/[A-Za-z0-9_-]+$/,
  /^\/rest\/1\.0\/unrestrict\/link$/
];

function cors(origin) {
  return {
    "Access-Control-Allow-Origin": origin || "*",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Authorization, Content-Type",
    "Access-Control-Max-Age": "86400",
    "Vary": "Origin"
  };
}

export default {
  async fetch(request) {
    const url = new URL(request.url);
    const origin = request.headers.get("Origin") || "*";
    const headers = cors(origin);

    if (request.method === "GET" && url.pathname === "/") {
      return new Response(JSON.stringify({ name: "Lampa Real-Debrid relay", status: "ok" }), {
        status: 200, headers: { ...headers, "Content-Type": "application/json" }
      });
    }

    if (request.method === "GET" && url.pathname === "/catalog/search") {
      const title = (url.searchParams.get("title") || "").trim().slice(0, 160);
      const year = (url.searchParams.get("year") || "").trim();
      if (!title) return new Response(JSON.stringify({ error: "title_required", streams: [] }), {
        status: 400, headers: { ...headers, "Content-Type": "application/json" }
      });
      try {
        const q = 'mediatype:movies AND title:("' + title.replace(/["\\\\]/g, " ") + '")';
        const searchUrl = new URL("https://archive.org/advancedsearch.php");
        searchUrl.searchParams.set("q", q);
        ["identifier","title","year","licenseurl","description"].forEach(f => searchUrl.searchParams.append("fl[]", f));
        searchUrl.searchParams.set("rows", "12");
        searchUrl.searchParams.set("output", "json");
        const found = await fetch(searchUrl.toString(), { headers: { "Accept": "application/json" } });
        if (!found.ok) throw new Error("Archive search HTTP " + found.status);
        const payload = await found.json();
        const docs = (payload.response && payload.response.docs) || [];
        const streams = [];
        for (const item of docs.slice(0, 12)) {
          const license = String(item.licenseurl || "").toLowerCase();
          const permitted = license.includes("creativecommons.org/licenses/publicdomain") ||
            license.includes("creativecommons.org/publicdomain") ||
            license.includes("creativecommons.org/licenses/by/") ||
            license.includes("creativecommons.org/licenses/by-sa/") ||
            license.includes("creativecommons.org/publicdomain/zero");
          if (!permitted || !item.identifier) continue;
          const metaResponse = await fetch("https://archive.org/metadata/" + encodeURIComponent(item.identifier));
          if (!metaResponse.ok) continue;
          const metadata = await metaResponse.json();
          const files = (metadata.files || []).filter(file => {
            const name = String(file.name || "").toLowerCase();
            return /\.(mp4|m4v|webm|ogv)$/.test(name) &&
              !file.name.includes("__ia_thumb") && !file.source?.includes("metadata");
          }).sort((a,b) => {
            const score = f => (String(f.name).toLowerCase().endsWith(".mp4") ? 10 : 0) +
              (Number(f.height) || 0) / 1000;
            return score(b) - score(a);
          });
          if (!files.length) continue;
          const file = files[0];
          streams.push({
            title: item.title || item.identifier,
            year: item.year || "",
            license: item.licenseurl,
            url: "https://archive.org/download/" + encodeURIComponent(item.identifier) + "/" +
              file.name.split("/").map(encodeURIComponent).join("/"),
            quality: file.height ? String(file.height) + "p" : "Archive",
            filename: file.name
          });
          if (streams.length >= 8) break;
        }
        return new Response(JSON.stringify({ streams }), {
          status: 200, headers: { ...headers, "Content-Type": "application/json", "Cache-Control": "public, max-age=300" }
        });
      } catch (error) {
        return new Response(JSON.stringify({ error: "archive_search_failed", message: error.message, streams: [] }), {
          status: 502, headers: { ...headers, "Content-Type": "application/json" }
        });
      }
    }

    if (request.method === "GET" && url.pathname === "/catalog/torrents") {
      const title = (url.searchParams.get("title") || "").trim().slice(0, 160);
      if (!title) return new Response(JSON.stringify({ torrents: [] }), {
        status: 400, headers: { ...headers, "Content-Type": "application/json" }
      });
      try {
        const q = 'mediatype:movies AND format:"Archive BitTorrent" AND title:("' + title.replace(/["\\\\]/g, " ") + '")';
        const searchUrl = new URL("https://archive.org/advancedsearch.php");
        searchUrl.searchParams.set("q", q);
        ["identifier","title","year","licenseurl"].forEach(f => searchUrl.searchParams.append("fl[]", f));
        searchUrl.searchParams.set("rows", "20");
        searchUrl.searchParams.set("output", "json");
        const found = await fetch(searchUrl.toString(), { headers: { "Accept": "application/json" } });
        if (!found.ok) throw new Error("Archive torrent search HTTP " + found.status);
        const payload = await found.json();
        const torrents = [];
        for (const item of ((payload.response && payload.response.docs) || [])) {
          const license = String(item.licenseurl || "").toLowerCase();
          const permitted = license.includes("creativecommons.org/publicdomain") ||
            license.includes("creativecommons.org/licenses/publicdomain") ||
            license.includes("creativecommons.org/licenses/by/") ||
            license.includes("creativecommons.org/licenses/by-sa/");
          if (!permitted || !item.identifier) continue;
          const metaResponse = await fetch("https://archive.org/metadata/" + encodeURIComponent(item.identifier));
          if (!metaResponse.ok) continue;
          const metadata = await metaResponse.json();
          const torrentFile = (metadata.files || []).find(file =>
            String(file.name || "").toLowerCase().endsWith(".torrent") &&
            !String(file.name || "").toLowerCase().includes("meta"));
          if (!torrentFile) continue;
          torrents.push({
            identifier: item.identifier,
            title: item.title || item.identifier,
            year: item.year || "",
            license: item.licenseurl,
            torrent_file: torrentFile.name
          });
          if (torrents.length >= 10) break;
        }
        return new Response(JSON.stringify({ torrents }), {
          status: 200, headers: { ...headers, "Content-Type": "application/json", "Cache-Control": "public, max-age=300" }
        });
      } catch (error) {
        return new Response(JSON.stringify({ error: "archive_torrent_search_failed", message: error.message, torrents: [] }), {
          status: 502, headers: { ...headers, "Content-Type": "application/json" }
        });
      }
    }

    if (request.method === "POST" && url.pathname === "/catalog/add-torrent") {
      const authorization = request.headers.get("Authorization");
      if (!authorization || !/^Bearer\\s+\\S+$/i.test(authorization)) {
        return new Response(JSON.stringify({ error: "authorization_required" }), {
          status: 401, headers: { ...headers, "Content-Type": "application/json" }
        });
      }
      try {
        const input = await request.json();
        const identifier = String(input.identifier || "").trim();
        if (!/^[a-zA-Z0-9._-]{1,120}$/.test(identifier)) throw new Error("Invalid Archive identifier");
        const metaResponse = await fetch("https://archive.org/metadata/" + encodeURIComponent(identifier));
        if (!metaResponse.ok) throw new Error("Archive metadata unavailable");
        const metadata = await metaResponse.json();
        const license = String(metadata.metadata && metadata.metadata.licenseurl || "").toLowerCase();
        const permitted = license.includes("creativecommons.org/publicdomain") ||
          license.includes("creativecommons.org/licenses/publicdomain") ||
          license.includes("creativecommons.org/licenses/by/") ||
          license.includes("creativecommons.org/licenses/by-sa/");
        if (!permitted) throw new Error("License not approved");
        const torrentFile = (metadata.files || []).find(file =>
          String(file.name || "").toLowerCase().endsWith(".torrent") &&
          !String(file.name || "").toLowerCase().includes("meta"));
        if (!torrentFile) throw new Error("Archive torrent file not found");
        const torrentUrl = "https://archive.org/download/" + encodeURIComponent(identifier) + "/" +
          torrentFile.name.split("/").map(encodeURIComponent).join("/");
        const torrentResponse = await fetch(torrentUrl);
        if (!torrentResponse.ok) throw new Error("Unable to download Archive torrent");
        const form = new FormData();
        form.append("file", await torrentResponse.blob(), torrentFile.name.split("/").pop());
        const rdResponse = await fetch(RD_ORIGIN + "/rest/1.0/torrents/addTorrent", {
          method: "PUT",
          headers: { Authorization: authorization },
          body: form
        });
        const rdBody = await rdResponse.text();
        return new Response(rdBody, {
          status: rdResponse.status,
          headers: { ...headers, "Content-Type": rdResponse.headers.get("Content-Type") || "application/json" }
        });
      } catch (error) {
        return new Response(JSON.stringify({ error: "add_archive_torrent_failed", message: error.message }), {
          status: 400, headers: { ...headers, "Content-Type": "application/json" }
        });
      }
    }

    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers });
    }

    if (!["GET", "POST"].includes(request.method)) {
      return new Response("Method not allowed", { status: 405, headers });
    }

    if (!ALLOWED.some(pattern => pattern.test(url.pathname))) {
      return new Response("Path not allowed", { status: 404, headers });
    }

    const upstream = new URL(url.pathname + url.search, RD_ORIGIN);
    const forwardHeaders = new Headers();
    const authorization = request.headers.get("Authorization");
    const contentType = request.headers.get("Content-Type");
    if (authorization) forwardHeaders.set("Authorization", authorization);
    if (contentType) forwardHeaders.set("Content-Type", contentType);

    try {
      const upstreamResponse = await fetch(upstream.toString(), {
        method: request.method,
        headers: forwardHeaders,
        body: request.method === "POST" ? await request.arrayBuffer() : undefined,
        redirect: "manual"
      });

      const responseHeaders = new Headers(headers);
      const upstreamType = upstreamResponse.headers.get("Content-Type");
      if (upstreamType) responseHeaders.set("Content-Type", upstreamType);
      return new Response(upstreamResponse.body, {
        status: upstreamResponse.status,
        headers: responseHeaders
      });
    } catch (_) {
      return new Response(JSON.stringify({ error: "Upstream request failed" }), {
        status: 502,
        headers: { ...headers, "Content-Type": "application/json" }
      });
    }
  }
};
