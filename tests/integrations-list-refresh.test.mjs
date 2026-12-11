import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";

test("creating a commerce webhook refreshes the server-rendered integrations list", () => {
  const component = readFileSync(
    new URL("../src/app/integrations/webhook-connector.tsx", import.meta.url),
    "utf8"
  );

  assert.match(component, /import \{ useRouter \} from "next\/navigation"/);
  assert.match(component, /const router = useRouter\(\)/);
  assert.match(component, /fetch\("\/api\/integrations\/webhooks"/);
  const createdState = component.indexOf("setCreated(result)");
  const refresh = component.indexOf("router.refresh()");
  assert.ok(createdState !== -1 && refresh > createdState);
});
