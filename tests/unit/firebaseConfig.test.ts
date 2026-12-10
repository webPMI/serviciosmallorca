import { describe, expect, it } from "vitest";
import { hasFirebaseAuthConfiguration, hasFirebaseCoreConfiguration } from "../../src/lib/firebaseConfig";

const coreConfig = {
  apiKey: "test-api-key",
  projectId: "test-project",
  appId: "test-app",
};

describe("Firebase client configuration", () => {
  it("allows core services with the minimum Firebase client values", () => {
    expect(hasFirebaseCoreConfiguration(coreConfig)).toBe(true);
    expect(hasFirebaseAuthConfiguration(coreConfig)).toBe(false);
  });

  it("requires the auth domain before exposing sign-in actions", () => {
    expect(hasFirebaseAuthConfiguration({ ...coreConfig, authDomain: "test-project.firebaseapp.com" })).toBe(true);
    expect(hasFirebaseAuthConfiguration({ ...coreConfig, authDomain: "" })).toBe(false);
    expect(
      hasFirebaseAuthConfiguration({ ...coreConfig, apiKey: "", authDomain: "test-project.firebaseapp.com" }),
    ).toBe(false);
  });
});
