import { describe, expect, it, vi } from "vitest";
import {
  ALLOWED_NAME_NATIONALITIES,
  buildNameApiUrl,
  fetchNameBatch,
  isAllowedEnglishName,
  NAME_BATCH_SIZE,
} from "./names";

describe("name API request", () => {
  it("only requests English-speaking Western national datasets", () => {
    const url = new URL(buildNameApiUrl("all", "Room42"));

    expect(url.pathname).toBe("/api/1.4/");
    expect(url.searchParams.get("nat")).toBe(ALLOWED_NAME_NATIONALITIES.join(","));
    expect(url.searchParams.get("page")).toBe("1");
    expect(url.searchParams.has("gender")).toBe(false);
  });

  it("preserves a selected gender filter", () => {
    const url = new URL(buildNameApiUrl("female", "Room42", 7));

    expect(url.searchParams.get("gender")).toBe("female");
    expect(url.searchParams.get("page")).toBe("7");
  });

  it("only accepts names from the curated English-language deck", () => {
    expect(isAllowedEnglishName("Charlotte")).toBe(true);
    expect(isAllowedEnglishName("William")).toBe(true);
    expect(isAllowedEnglishName("Miguel")).toBe(false);
    expect(isAllowedEnglishName("Noémie")).toBe(false);
    expect(isAllowedEnglishName("Arnaud")).toBe(false);
  });

  it.each(["male", "female", "all"] as const)(
    "enforces the %s room filter locally even when the API returns unexpected genders",
    async (filter) => {
      const originalFetch = globalThis.fetch;
      globalThis.fetch = vi.fn(async () => new Response(JSON.stringify({
        results: [
          { gender: "female", name: { first: "Charlotte" }, nat: "GB" },
          { gender: "male", name: { first: "William" }, nat: "GB" },
          { gender: "male", name: { first: "Amelia" }, nat: "US" },
          { gender: "female", name: { first: "Henry" }, nat: "US" },
          { gender: "unknown", name: { first: "James" }, nat: "US" },
        ],
      })));

      try {
        const batch = await fetchNameBatch(filter, "Room42");
        expect(batch.names).toHaveLength(NAME_BATCH_SIZE);
        expect(batch.source).toBe("randomuser");
        expect(batch.names.some(({ name }) => name === "William")).toBe(filter !== "female");
        expect(batch.names.some(({ name }) => name === "Charlotte")).toBe(filter !== "male");
        if (filter !== "all") {
          expect(batch.names.every(({ gender }) => gender === filter)).toBe(true);
          expect(batch.names.every(({ name }) => isAllowedEnglishName(name, filter))).toBe(true);
          // A name from the other curated list must not slip through even when
          // the API labels it as the selected gender.
          expect(batch.names.some(({ name }) => name === (filter === "male" ? "Amelia" : "Henry"))).toBe(false);
        } else {
          expect(batch.names.some(({ gender }) => gender === "male")).toBe(true);
          expect(batch.names.some(({ gender }) => gender === "female")).toBe(true);
        }
        expect(batch.names.every(({ gender }) => gender === "male" || gender === "female")).toBe(true);

        const next = await fetchNameBatch(filter, "Room42", batch.nextPage, batch.names.map(({ name }) => name));
        expect(next.names).toHaveLength(NAME_BATCH_SIZE);
        expect(next.names.every(({ name }) => !batch.names.some((previous) => previous.name === name))).toBe(true);
        if (filter !== "all") {
          expect(next.names.every(({ gender, name }) => gender === filter && isAllowedEnglishName(name, filter))).toBe(true);
        }
      } finally {
        globalThis.fetch = originalFetch;
      }
    },
  );

  it("removes names already reviewed in the room from later batches", async () => {
    const originalFetch = globalThis.fetch;
    const warning = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    globalThis.fetch = async () => {
      throw new Error("offline");
    };

    try {
      const first = await fetchNameBatch("female", "Room42");
      const second = await fetchNameBatch(
        "female",
        "Room42",
        first.nextPage,
        first.names.map(({ name }) => name),
      );

      expect(first.names).toHaveLength(NAME_BATCH_SIZE);
      expect(second.names).toHaveLength(NAME_BATCH_SIZE);
      expect(second.names.some(({ name }) => first.names.some((firstName) => firstName.name === name))).toBe(false);
    } finally {
      globalThis.fetch = originalFetch;
      warning.mockRestore();
    }
  });
});
