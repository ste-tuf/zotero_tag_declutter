// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from "vitest";
import { TagDeclutterService } from "../src/backend/service";
import { MemoryLibrary, MemoryStorage } from "../src/backend/testing/memory";
import type { EmbeddingConfig } from "../src/backend/zotero/createBackend";
import { App } from "../src/ui/dom/app";
import { modelDownload } from "../src/ui/model/modelDownload";

const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));

describe("model download help", () => {
  it("links the Hugging Face page and each file for the precision", () => {
    const d = modelDownload("q8");
    expect(d.page).toBe(
      "https://huggingface.co/Xenova/paraphrase-multilingual-MiniLM-L12-v2",
    );
    expect(d.files.map((f) => f.path)).toEqual([
      "config.json",
      "tokenizer.json",
      "tokenizer_config.json",
      "onnx/model_quantized.onnx",
    ]);
    expect(d.files[3].url).toBe(
      `${d.page}/resolve/main/onnx/model_quantized.onnx?download=true`,
    );
  });

  it("clones without large files, then pulls only the one needed", () => {
    expect(modelDownload("fp16").commands).toBe(
      [
        "GIT_LFS_SKIP_SMUDGE=1 git clone https://huggingface.co/Xenova/paraphrase-multilingual-MiniLM-L12-v2",
        "cd paraphrase-multilingual-MiniLM-L12-v2",
        'git lfs pull --include "onnx/model_fp16.onnx"',
      ].join("\n"),
    );
    expect(modelDownload("fp32").files[3].path).toBe("onnx/model.onnx");
  });
});

describe("the Model… dialog", () => {
  let app: App;
  afterEach(() => app.dispose());

  it("opens links outside the window and follows the precision", async () => {
    const svc = new TagDeclutterService(
      new MemoryLibrary().addItem(1, ["a"]),
      new MemoryStorage(),
    );
    await svc.init();
    document.body.innerHTML = "<div id='td-root'></div>";
    const root = document.getElementById("td-root")!;
    const opened: string[] = [];
    const copied: string[] = [];
    const cfg: EmbeddingConfig = {
      backend: "transformers",
      modelDir: "",
      modelId: "m",
      dtype: "q8",
      serverURL: "",
    };
    app = new App(
      {
        service: svc,
        libraryName: "x",
        openURL: (u) => opened.push(u),
        copyText: (t) => copied.push(t),
        embedding: {
          getConfig: () => cfg,
          configure: async () => svc.getEmbeddingStatus(),
          checkModelDir: async () => ({ ok: true, missing: [] }),
        },
      },
      root,
    );
    app.showScreen("queue");
    const btn = (re: RegExp) =>
      [...document.querySelectorAll("button")].find((b) =>
        re.test(b.textContent ?? ""),
      ) as HTMLElement;
    btn(/^Model/).click();
    await tick(20);
    const help = document.querySelector(".td-model-help")!;
    expect(help.querySelector("pre")!.textContent).toContain(
      "onnx/model_quantized.onnx",
    );
    (help.querySelector("a") as HTMLElement).click();
    expect(opened).toEqual([
      "https://huggingface.co/Xenova/paraphrase-multilingual-MiniLM-L12-v2",
    ]);
    btn(/^Copy$/).click();
    expect(copied[0]).toMatch(/^GIT_LFS_SKIP_SMUDGE=1 git clone /);

    const precision = [...document.querySelectorAll("select")].find((s) =>
      [...s.options].some((o) => o.value === "fp16"),
    )!;
    precision.value = "fp16";
    precision.dispatchEvent(new Event("change"));
    expect(document.querySelector(".td-model-help pre")!.textContent).toContain(
      "onnx/model_fp16.onnx",
    );
  });
});
