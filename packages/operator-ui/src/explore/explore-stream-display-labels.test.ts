// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import test from "node:test";

import { buildManifestMetadata, resolveStreamDisplayLabel } from "./explore-data-assembler.ts";

test("Stream display labels: timeline_points displays as human label, not protocol ID", () => {
  const streamDisplayLabels = new Map<string, string>([
    ["google-maps::timeline_points", "Your Google Maps location points"],
    ["google-maps::timeline_segments", "Your Google Maps visits and activities"],
  ]);

  const label = resolveStreamDisplayLabel(streamDisplayLabels, "google-maps", "timeline_points");
  assert.equal(label, "Your Google Maps location points");
  assert.notEqual(label, "timeline_points");
});

test("Stream display labels: missing label falls back to stream name in filter", () => {
  const streamDisplayLabels = new Map<string, string>();
  const label = resolveStreamDisplayLabel(streamDisplayLabels, "gmail", "messages");
  assert.equal(label, "messages");
});

test("Stream display labels: preserves protocol stream names when no label exists", () => {
  const streamDisplayLabels = new Map<string, string>([
    ["google-maps::timeline_points", "Your Google Maps location points"],
  ]);

  assert.equal(resolveStreamDisplayLabel(streamDisplayLabels, "google-maps", "unknown_stream"), "unknown_stream");
});

test("Explore manifest indexing falls back for blank and missing labels and preserves real labels", async () => {
  const listConnectorManifests = async () => [
    {
      connector_id: "https://registry.pdpp.dev/connectors/example",
      connector_key: "example",
      streams: [
        { name: "blank_label", display: { label: "   " } },
        { name: "orders", display: { label: "Orders" } },
        { name: "no_label" },
      ],
    },
  ];
  const { streamDisplayLabels } = await buildManifestMetadata({ listConnectorManifests });
  assert.equal(resolveStreamDisplayLabel(streamDisplayLabels, "example", "blank_label"), "blank_label");
  assert.equal(resolveStreamDisplayLabel(streamDisplayLabels, "example", "orders"), "Orders");
  assert.equal(resolveStreamDisplayLabel(streamDisplayLabels, "example", "no_label"), "no_label");
});
