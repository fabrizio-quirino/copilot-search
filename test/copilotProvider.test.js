import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { getBaseDirectory } from "../server/copilotProvider.js";

describe("diretório do provider Copilot", () => {
  it("usa o diretório configurado ou ~/.copilot sem token e não escolhe um persistente com token", () => {
    assert.equal(
      getBaseDirectory({ token: undefined, copilotHome: "/custom/copilot", home: "/home/test" }),
      "/custom/copilot",
    );
    assert.equal(
      getBaseDirectory({ token: undefined, copilotHome: "", home: "/home/test" }),
      "/home/test/.copilot",
    );
    assert.equal(
      getBaseDirectory({ token: "token", copilotHome: "/custom/copilot", home: "/home/test" }),
      null,
    );
  });
});
