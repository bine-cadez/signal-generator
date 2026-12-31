import { vi } from "vitest";

/** No test may depend on the network. Every hostname leads to a public address, unless a test says otherwise. */
vi.mock("node:dns", () => {
  const promises = { lookup: vi.fn(async () => [{ address: "93.184.215.14", family: 4 }]) };
  return { promises, default: { promises } };
});
