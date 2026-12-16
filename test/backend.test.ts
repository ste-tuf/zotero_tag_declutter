import { assert } from "chai";
import { config } from "../package.json";

// Runs inside Zotero (npm run test:zotero), against a test profile.
describe("backend", function () {
  const api = () => (Zotero as any)[config.addonInstance].api;

  it("starts and reads the Library", function () {
    assert.isTrue(api().service.isLoaded);
    assert.isArray(api().service.getTags());
  });

  it("renames, merges and undoes through Zotero", async function () {
    const item = new Zotero.Item("book");
    item.setField("title", "Tag Declutter test");
    item.addTag("td-test-a");
    item.addTag("td-test-b", 1);
    await item.saveTx();
    const svc = api().service;
    await svc.refresh();

    const entry = await svc.merge(["td-test-a", "td-test-b"], "TD Test");
    assert.deepEqual(
      item.getTags().map((t: any) => t.tag),
      ["TD Test"],
    );
    assert.deepEqual(svc.getSynonyms()["TD Test"], ["td-test-a", "td-test-b"]);

    await svc.undo(entry.id);
    const tags = item
      .getTags()
      .sort((x: any, y: any) => x.tag.localeCompare(y.tag));
    assert.deepEqual(tags, [
      { tag: "td-test-a" },
      { tag: "td-test-b", type: 1 },
    ]);
    await item.eraseTx();
  });
});
