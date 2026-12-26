import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createServer } from "vite";

let viteServer;
let EstateDetailDrawer;
let toSafeHttpUrl;

before(async () => {
  viteServer = await createServer({
    server: { middlewareMode: true },
    appType: "custom",
    logLevel: "error",
    optimizeDeps: { noDiscovery: true },
  });
  const mod = await viteServer.ssrLoadModule("/src/components/EstateDetailDrawer.tsx");
  EstateDetailDrawer = mod.EstateDetailDrawer;
  toSafeHttpUrl = mod.toSafeHttpUrl;
});

after(async () => {
  if (viteServer) {
    await viteServer.close();
  }
});

describe("toSafeHttpUrl", () => {
  it("allows http and https URLs and trims surrounding whitespace", () => {
    assert.equal(toSafeHttpUrl("http://example.com"), "http://example.com/");
    assert.equal(
      toSafeHttpUrl("https://example.com/archive.pdf#page=8"),
      "https://example.com/archive.pdf#page=8"
    );
    assert.equal(
      toSafeHttpUrl("  https://github.com/akintayo57/visual_history  "),
      "https://github.com/akintayo57/visual_history"
    );
  });

  it("rejects unsafe schemes, malformed URLs, and empty values", () => {
    const unsafe = [
      "javascript:void('href-scheme-marker')",
      "  javascript:alert(1)  ",
      "JAVASCRIPT:alert(1)",
      "data:text/html,<script>alert(1)</script>",
      "vbscript:msgbox(1)",
      "file:///etc/passwd",
      "not-a-valid-url",
      "",
      "   ",
      null,
      undefined,
    ];
    for (const raw of unsafe) {
      assert.equal(toSafeHttpUrl(raw), null, `Expected null for ${String(raw)}`);
    }
  });
});

describe("EstateDetailDrawer source link rendering", () => {
  function renderDrawerWithSources(sources) {
    const sourcesById = new Map(sources.map((s) => [s.source_id, s]));
    const estate = {
      type: "Feature",
      geometry: { type: "Point", coordinates: [-59.64, 13.25] },
      properties: {
        estate_pcode: "BB-STP-E0001",
        territory_pcode: "BB-STP",
        name: "Sample Estate",
        alt_names: [],
        estate_type: "sugar",
        status: "active",
        valid_from: 1834,
        valid_to: 1834,
        geocode_confidence: "verified_survey",
        enslaved_count: 100,
        primary_source_ids: sources.map((s) => s.source_id),
        has_polygon: false,
      },
    };

    return renderToStaticMarkup(
      React.createElement(EstateDetailDrawer, {
        estate,
        footprint: null,
        containingWard: null,
        sourcesById,
        estatesByPcode: new Map([[estate.properties.estate_pcode, estate]]),
        wardsById: new Map(),
        lineageEvents: [],
        useTimeline: false,
        activeYear: 1834,
        onJumpToYear: () => {},
        onClose: () => {},
        onZoomToEstate: () => {},
        onSelectEstateByPcode: () => {},
        onInspectWard: () => {},
        onInspectWardById: () => {},
        onResetView: () => {},
      })
    );
  }

  it("renders <strong> instead of <a href> for javascript:, data:, and malformed URLs", () => {
    const html = renderDrawerWithSources([
      {
        source_id: "SRC-XSS-JS",
        title: "Unsafe JS Source",
        repository: "Test Repo",
        url: "javascript:void('href-scheme-marker')",
        citation_text: "Test citation",
      },
      {
        source_id: "SRC-XSS-PADDED",
        title: "Padded JS Source",
        repository: "Test Repo",
        url: "   javascript:alert(1)",
        citation_text: "Test citation",
      },
      {
        source_id: "SRC-XSS-DATA",
        title: "Unsafe Data Source",
        repository: "Test Repo",
        url: "data:text/html,<script>alert(1)</script>",
        citation_text: "Test citation",
      },
      {
        source_id: "SRC-BAD-URL",
        title: "Malformed Source",
        repository: "Test Repo",
        url: "not a url",
        citation_text: "Test citation",
      },
    ]);

    assert.doesNotMatch(html, /<a\b[^>]*class="source-link"/i);
    assert.doesNotMatch(html, /javascript:/i);
    assert.match(html, /<strong>Unsafe JS Source<\/strong>/);
    assert.match(html, /<strong>Padded JS Source<\/strong>/);
    assert.match(html, /<strong>Unsafe Data Source<\/strong>/);
    assert.match(html, /<strong>Malformed Source<\/strong>/);
  });

  it("renders <a class=\"source-link\"> for valid https:// URLs", () => {
    const html = renderDrawerWithSources([
      {
        source_id: "SRC-SAFE-HTTPS",
        title: "Safe Archive Source",
        repository: "Test Repo",
        url: "https://github.com/akintayo57/visual_history",
        citation_text: "Test citation",
      },
    ]);

    assert.match(
      html,
      /<a class="source-link" href="https:\/\/github\.com\/akintayo57\/visual_history" target="_blank" rel="noopener noreferrer">Safe Archive Source<\/a>/
    );
  });
});
