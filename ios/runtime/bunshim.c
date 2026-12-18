/* agent2api-bun: Bun CLI shim that delegates to Node.js for Agent2API-iOS.
 *
 * Agent2API supports an external Bun runtime via AGENT2API_BUN_PATH. On iOS
 * there is no Bun runtime, but Node 22 (Procursus) is available. This shim
 * implements the small subset of the bun CLI surface that agent2api-server
 * uses and forwards execution to node (plus a Node polyfill for Bun.* APIs):
 *
 *   bun --no-env-file -e "console.log('agent2api-bun:' + Bun.version)"
 *   bun install --production --ignore-scripts --no-progress --no-env-file
 *   bun run --no-env-file <script> [args...]
 *
 * It runs in the "real" iOS filesystem view on RootHide, so it locates the
 * bootstrap inside /var/containers/Bundle/Application/.jbroot-* (or /var/jb
 * on regular rootless jailbreaks) dynamically at runtime.
 *
 * --self-install <dir> copies this binary to <dir>/bun and the Node polyfill
 * (read from stdin) to <dir>/agent2api-bun-shim.mjs.
 */
#include <dirent.h>
#include <errno.h>
#include <mach-o/dyld.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/stat.h>
#include <sys/types.h>
#include <unistd.h>

static char g_root[768];
static char g_node[1024];
static char g_npm[1024];
static char g_shim[1024];

static int is_exec(const char *p) {
  struct stat st;
  return stat(p, &st) == 0 && S_ISREG(st.st_mode) && (st.st_mode & S_IXUSR);
}

static int is_file(const char *p) {
  struct stat st;
  return stat(p, &st) == 0 && S_ISREG(st.st_mode);
}

static int try_root(const char *root) {
  static const char *nodes[] = {
      "usr/local/bin/node22", "usr/bin/node", "usr/local/bin/node", "bin/node", NULL};
  static const char *npms[] = {
      "usr/local/lib/node_modules/npm/bin/npm-cli.js",
      "usr/lib/node_modules/npm/bin/npm-cli.js", NULL};
  char buf[1024];
  int i;
  for (i = 0; nodes[i]; i++) {
    snprintf(buf, sizeof(buf), "%s/%s", root, nodes[i]);
    if (is_exec(buf)) {
      snprintf(g_node, sizeof(g_node), "%s", buf);
      snprintf(g_root, sizeof(g_root), "%s", root);
      break;
    }
  }
  if (!g_node[0]) return 0;
  for (i = 0; npms[i]; i++) {
    snprintf(buf, sizeof(buf), "%s/%s", root, npms[i]);
    if (is_file(buf)) {
      snprintf(g_npm, sizeof(g_npm), "%s", buf);
      break;
    }
  }
  return 1;
}

static void find_env(void) {
  DIR *d;
  struct dirent *e;
  char root[768];
  if (try_root("/var/jb")) return; /* regular rootless: /var/jb is a real dir */
  d = opendir("/var/containers/Bundle/Application");
  if (!d) return;
  while ((e = readdir(d)) != NULL) {
    if (strncmp(e->d_name, ".jbroot-", 8) == 0) {
      snprintf(root, sizeof(root), "/var/containers/Bundle/Application/%s", e->d_name);
      if (try_root(root)) break;
    }
  }
  closedir(d);
}

static void find_shim_js(void) {
  char self[1024];
  uint32_t sz = sizeof(self);
  if (_NSGetExecutablePath(self, &sz) == 0) {
    char *slash = strrchr(self, '/');
    if (slash) {
      *slash = 0;
      snprintf(g_shim, sizeof(g_shim), "%s/agent2api-bun-shim.mjs", self);
      if (is_file(g_shim)) return;
    }
  }
  if (g_root[0]) {
    snprintf(g_shim, sizeof(g_shim), "%s/usr/share/agent2api-ios/agent2api-bun-shim.mjs", g_root);
    if (is_file(g_shim)) return;
  }
  snprintf(g_shim, sizeof(g_shim), "/var/mobile/Library/Agent2API/bin/agent2api-bun-shim.mjs");
}

static int mkdir_p(const char *path) {
  char tmp[1024];
  char *p;
  size_t len = strlen(path);
  if (len == 0 || len >= sizeof(tmp)) return -1;
  memcpy(tmp, path, len + 1);
  while (len > 1 && tmp[len - 1] == '/') tmp[--len] = 0;
  for (p = tmp + 1; *p; p++) {
    if (*p == '/') {
      *p = 0;
      if (mkdir(tmp, 0755) != 0 && errno != EEXIST) return -1;
      *p = '/';
    }
  }
  if (mkdir(tmp, 0755) != 0 && errno != EEXIST) return -1;
  return 0;
}

static int copy_self(const char *dst, mode_t mode) {
  char self[1024];
  uint32_t sz = sizeof(self);
  FILE *in, *out;
  char buf[8192];
  size_t n;
  if (_NSGetExecutablePath(self, &sz) != 0) return -1;
  in = fopen(self, "rb");
  if (!in) return -1;
  out = fopen(dst, "wb");
  if (!out) {
    fclose(in);
    return -1;
  }
  while ((n = fread(buf, 1, sizeof(buf), in)) > 0) {
    if (fwrite(buf, 1, n, out) != n) {
      fclose(in);
      fclose(out);
      return -1;
    }
  }
  fclose(in);
  fclose(out);
  chmod(dst, mode);
  return 0;
}

static int do_self_install(const char *destdir) {
  char bun[1024], js[1024], buf[8192];
  FILE *f;
  size_t n;
  if (mkdir_p(destdir) != 0) {
    fprintf(stderr, "agent2api-bun: mkdir %s: %s\n", destdir, strerror(errno));
    return 1;
  }
  snprintf(bun, sizeof(bun), "%s/bun", destdir);
  snprintf(js, sizeof(js), "%s/agent2api-bun-shim.mjs", destdir);
  if (copy_self(bun, 0755) != 0) {
    fprintf(stderr, "agent2api-bun: copy self -> %s failed\n", bun);
    return 1;
  }
  f = fopen(js, "wb");
  if (!f) {
    fprintf(stderr, "agent2api-bun: open %s: %s\n", js, strerror(errno));
    return 1;
  }
  while ((n = fread(buf, 1, sizeof(buf), stdin)) > 0) fwrite(buf, 1, n, f);
  fclose(f);
  chmod(js, 0644);
  printf("agent2api-bun: installed %s\n", bun);
  return 0;
}

int main(int argc, char **argv) {
  const char *clean[512];
  char *out[600];
  int cn = 0, on = 0, i, idx;
  char url[1100];

  if (argc >= 3 && strcmp(argv[1], "--self-install") == 0)
    return do_self_install(argv[2]);

  find_env();
  find_shim_js();

  if (argc >= 2 && strcmp(argv[1], "--print-paths") == 0) {
    printf("node=%s\nnpm=%s\nshim=%s\nroot=%s\n", g_node, g_npm, g_shim, g_root);
    return 0;
  }
  if (argc == 2 && (strcmp(argv[1], "--version") == 0 || strcmp(argv[1], "-v") == 0)) {
    printf("1.4.2\n");
    return 0;
  }
  if (!g_node[0]) {
    fprintf(stderr, "agent2api-bun: node runtime not found\n");
    return 127;
  }

  /* strip bun-only flags ("--no-env-file") */
  for (i = 1; i < argc && cn < 500; i++) {
    if (strcmp(argv[i], "--no-env-file") == 0) continue;
    clean[cn++] = argv[i];
  }

  out[on++] = g_node;
  if (cn > 0 && (strcmp(clean[0], "install") == 0 || strcmp(clean[0], "add") == 0 ||
                 strcmp(clean[0], "i") == 0)) {
    int seen_ignore = 0;
    if (!g_npm[0]) {
      fprintf(stderr, "agent2api-bun: npm-cli.js not found\n");
      return 127;
    }
    out[on++] = g_npm;
    out[on++] = "install";
    for (i = 1; i < cn; i++) {
      if (strcmp(clean[i], "--production") == 0) {
        out[on++] = "--omit=dev";
        continue;
      }
      if (strcmp(clean[i], "--ignore-scripts") == 0) seen_ignore = 1;
      out[on++] = (char *)clean[i];
    }
    if (!seen_ignore) out[on++] = "--ignore-scripts";
    out[on++] = "--no-audit";
    out[on++] = "--no-fund";
    out[on++] = NULL;
  } else {
    idx = 0;
    if (cn > 0 && strcmp(clean[0], "run") == 0) idx = 1;
    snprintf(url, sizeof(url), "file://%s", g_shim);
    out[on++] = "--import";
    out[on++] = url;
    for (i = idx; i < cn; i++) out[on++] = (char *)clean[i];
    out[on++] = NULL;
  }

  execv(g_node, out);
  fprintf(stderr, "agent2api-bun: execv %s failed: %s\n", g_node, strerror(errno));
  return 127;
}
