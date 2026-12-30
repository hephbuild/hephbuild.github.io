{ pkgs, lib, ... }:

{
  languages.javascript = {
    enable = true;
    # Node 24 (current LTS). Node 26 is not released yet (~Oct 2026).
    package = pkgs.nodejs_24;
    npm.enable = true;
  };

  # Playwright browsers come from nixpkgs (not `npx playwright install`), so the
  # npm `playwright` dep MUST match this driver version. Check with:
  #   nix eval --raw nixpkgs#playwright-driver.version   (currently 1.59.1)
  #
  # util-linux has `script`, which check-by-example runs heph under to capture
  # what a terminal shows. macOS comes with its own.
  packages = lib.optionals pkgs.stdenv.isLinux [ pkgs.util-linux ];
  env = {
    PLAYWRIGHT_BROWSERS_PATH = pkgs.playwright-driver.browsers;
    PLAYWRIGHT_SKIP_VALIDATE_HOST_REQUIREMENTS = "true";
    # npm install must NOT try to download its own browsers — use the nix ones.
    PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD = "1";
    # onnxruntime-node (pulled in by transformers.js for build-time search
    # embeddings) downloads its CUDA add-on from GitHub releases on linux-x64
    # during `npm ci`. We only run on CPU, and that asset 404s — skip it. The
    # CPU binaries ship inside the npm package.
    ONNXRUNTIME_NODE_INSTALL_CUDA = "skip";
  };

  # CI enters the shell with `devenv --profile=ci shell`. Same tools and scripts,
  # without the browsers: nothing there takes screenshots, and they are 1 GB for
  # every job to restore.
  # Keep the `=`: devenv 2.1, which CI runs, rejects `--profile ci shell`.
  profiles.ci.module = {
    env.PLAYWRIGHT_BROWSERS_PATH = lib.mkForce "";
  };

  # Scripts mirrored by CI (see .github/workflows/deploy.yml) so local and CI
  # runs are identical — everything happens inside `devenv shell`.
  scripts.install.exec = "npm ci";
  scripts.lint.exec = "npm run lint";
  scripts.build.exec = "npm run build";
  scripts.dev.exec = "npm run start";
  # Run every Heph by example page against the heph on PATH (or $HEPH_BIN) and
  # compare the output. Usage: check-by-example [--update] [--keep] [slug...]
  scripts.check-by-example.exec = "node scripts/check-by-example.mjs \"$@\"";
  # Screenshot a URL. Usage: screenshot <url> [out.png] [desktop|mobile]
  scripts.screenshot.exec = "node scripts/screenshot.mjs \"$@\"";
}
