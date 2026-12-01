import { describe, expect, it } from "vitest";
import { createUserModels, isSelectableModel, PROVIDERS } from "./providers";

describe("provider registry", () => {
  const models = createUserModels("unit-test-user");

  it("registers every offered provider with pi", () => {
    for (const provider of PROVIDERS) {
      expect(models.getProvider(provider.id), provider.id).toBeDefined();
    }
  });

  it("only offers OAuth sign-in where pi supports it", () => {
    for (const provider of PROVIDERS.filter((p) => p.oauthLabel)) {
      expect(models.getProvider(provider.id)?.auth.oauth, provider.id).toBeDefined();
    }
  });

  it("has at least one preferred model in each provider's catalog", () => {
    for (const provider of PROVIDERS) {
      const ids = new Set(models.getModels(provider.id).map((m) => m.id));
      expect(provider.preferredModels.some((id) => ids.has(id)), provider.id).toBe(true);
    }
  });

  it("hides specialised models from the picker", () => {
    const all = models.getModels();
    const hidden = all.filter((m) => !isSelectableModel(m)).map((m) => m.id);
    expect(hidden.some((id) => id.includes("deep-research"))).toBe(true);
    expect(all.filter(isSelectableModel).length).toBeGreaterThan(10);
  });
});
