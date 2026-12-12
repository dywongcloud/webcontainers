/**
 * Checks of the playground's reload persistence helpers: `pnpm check:persist` (Node 22.18 or later runs the TypeScript as written).
 * Each check names what it protects; a failure prints the line and both answers and the exit status is 1.
 */
import { isBulk, needsPackages, restartDirectory, restartLine, withInstall } from "../src/persist/restartLine.ts";
import { samePorts } from "../src/persist/samePorts.ts";
import { commitSave, editorDiff } from "../src/persist/editor.ts";

let failed = 0;
function same(name: string, got: unknown, want: unknown): void {
	const ok = JSON.stringify(got) === JSON.stringify(want);
	if (!ok) failed++;
	console.log(`${ok ? "PASS" : "FAIL"} ${name}${ok ? "" : `\n  got  ${JSON.stringify(got)}\n  want ${JSON.stringify(want)}`}`);
}

// a line that only starts the server is typed again as it was
same("a plain server line", restartLine("npm run dev"), "npm run dev");
same("cd and the server", restartLine("cd my-app && npm run dev"), "cd my-app && npm run dev");
same("an environment prefix on one command", restartLine("PORT=3001 npm run dev"), "PORT=3001 npm run dev");
same("a pipe is not a chain", restartLine("npm run dev | tee dev.log"), "npm run dev | tee dev.log");
same("a redirect with &", restartLine("npm run dev > dev.log 2>&1"), "npm run dev > dev.log 2>&1");

// the work before the server is not done again, where and with what it runs is kept
same("scaffold, cd, server (the line that left no server after a reload)", restartLine("npx create-next-app@latest my-app --yes --use-npm --disable-git && cd my-app && npm run dev"), "cd my-app && npm run dev");
same("install before the server", restartLine("cd my-app && npm install && npm run dev"), "cd my-app && npm run dev");
same("export before the server", restartLine("export PORT=3001 && npm run dev"), "export PORT=3001 && npm run dev");
same("an assignment alone before the server", restartLine("PORT=3001 && npm run dev"), "PORT=3001 && npm run dev");
same("a build before the start", restartLine("npm run build && npm start"), "npm start");
same("sequence with semicolons", restartLine("cd a; cd b; npm run dev"), "cd a && cd b && npm run dev");
same("quotes hide an operator", restartLine('echo "a && b" && node server.js'), "node server.js");
same("an escaped quote inside quotes", restartLine('echo "a \\" && b" && node server.js'), "node server.js");

// anything that is not a plain chain is typed as it was, which is what the restore always did
same("an || makes the last command a fallback", restartLine("node server.js || echo failed"), "node server.js || echo failed");
same("a background command", restartLine("npm run dev & sleep 5 && curl localhost:3000"), "npm run dev & sleep 5 && curl localhost:3000");
same("a subshell", restartLine("(cd my-app && npm run dev)"), "(cd my-app && npm run dev)");
same("an unbalanced quote", restartLine('echo "a && node server.js'), 'echo "a && node server.js');
same("a line that ends in a setup command", restartLine("npm run dev && cd .."), "npm run dev && cd ..");
same("an empty line", restartLine("   "), "");
same("surrounding space", restartLine("  npm run dev  "), "npm run dev");

// what the copy of the container keeps: what a person wrote, not what an install or a build wrote
same("a project file is not bulk", isBulk("/my-app/package.json"), false);
same("a source file is not bulk", isBulk("/my-app/app/page.tsx"), false);
same("node_modules is bulk", isBulk("/my-app/node_modules/next/package.json"), true);
same("the npm cache is bulk", isBulk("/.npm/_cacache/index-v5/ab/cd"), true);
same("a build output is bulk", isBulk("/my-app/.next/server/app/page.js"), true);
same("a download cache is bulk", isBulk("/home/.cache/next-swc/package/next-swc.linux-x64-gnu.node"), true);
same("a file named like node_modules is not bulk", isBulk("/my-app/node_modules.txt"), false);

// where the restart line runs, and whether its packages must be installed first (the copy holds no node_modules)
same("directory: none given", restartDirectory("npm run dev"), "/");
same("directory: relative cd", restartDirectory("cd my-app && npm run dev"), "/my-app");
same("directory: absolute and ..", restartDirectory("cd /a/b && cd ../c && npm start"), "/a/c");
same("directory: nested relative", restartDirectory("cd a; cd b/c && npm run dev"), "/a/b/c");
same("directory: a variable is not known", restartDirectory("cd $HOME && npm run dev"), null);
same("directory: cd - is not known", restartDirectory("cd - && npm run dev"), null);
same("directory: quotes are not known", restartDirectory('cd "my app" && npm run dev'), null);
same("directory: not a chain", restartDirectory("cd a || cd b"), null);
same("packages: npm run", needsPackages("cd my-app && npm run dev"), true);
same("packages: npx", needsPackages("npx next dev"), true);
same("packages: yarn", needsPackages("yarn dev"), true);
same("packages: node on a file", needsPackages("node server.js"), false);
same("packages: an install is not one", needsPackages("cd my-app && npm install"), false);
same("packages: npm ci is not one", needsPackages("npm ci"), false);
same("install goes in front of the last command", withInstall("cd my-app && npm run dev"), "cd my-app && npm install && npm run dev");
same("install with no cd", withInstall("npm start"), "npm install && npm start");
same("restart after the second reload drops the install again", restartLine("cd my-app && npm install && npm run dev"), "cd my-app && npm run dev");

// the 1 Hz poll keeps state identity when no port changed: 60 identical ticks are 0 state updates
let previous: readonly number[] = [3000, 5173];
let updates = 0;
for (let tick = 0; tick < 60; tick++) {
	const incoming = [3000, 5173]; // listActiveServers mints a fresh array each reply
	const next = samePorts(previous, incoming);
	if (!Object.is(previous, next)) updates++;
	previous = next;
}
same("60 identical active-server polls cause no state update", updates, 0);
const changed = samePorts(previous, [3000, 5173, 8080]);
same("one changed port is exactly one new state value", Object.is(previous, changed), false);
same("a changed port list keeps the new ports", Array.from(changed), [3000, 5173, 8080]);
same("same order, same ports, different array keeps the old identity", Object.is(samePorts(previous, [3000, 5173]), previous), true);
same("a reordered port list is a real change", Object.is(samePorts(previous, [5173, 3000]), previous), false);
same("a shorter port list is a real change", Object.is(samePorts(previous, [3000]), previous), false);
const empty: readonly number[] = [];
same("an empty list is unchanged by identity", Object.is(samePorts(empty, []), empty), true);

// clearing the editor to the empty string is a real change; undefined is Monaco's no-change case
same("clearing all editor content is savable", editorDiff("", "old body"), { content: "", dirty: true });
same("identical content is clean", editorDiff("old body", "old body"), { content: "old body", dirty: false });
same("undefined is no editor change", editorDiff(undefined, "old body"), null);
same("a real edit is dirty", editorDiff("new body", "old body"), { content: "new body", dirty: true });

// an async container write that rejects must NOT apply the saved state (setIsDirty(false) used to run in try/catch)
let applied = 0;
let failedSaves = 0;
await commitSave(() => Promise.resolve(), () => { applied++; }, () => { failedSaves++; });
same("a settled write applies the saved state", [applied, failedSaves], [1, 0]);
await commitSave(() => Promise.reject(new Error("ENOSPC")), () => { applied++; }, () => { failedSaves++; });
same("a rejected write keeps the dirty state and reports the failure", [applied, failedSaves], [1, 1]);

// an edit during the in-flight write must not be marked saved (stale-apply race)
let staleApplied = 0;
let staleReported = 0;
let saveToken = 'A';
let release: (() => void) | null = null;
const pending = commitSave(
	() => new Promise<void>((resolve) => { release = resolve; }),
	() => { staleApplied++; },
	() => { staleReported++; },
	() => saveToken === 'A',
	() => { staleReported += 10; }
);
saveToken = 'B';
if (release !== null) (release as () => void)();
await pending;
same("an edit during the write keeps the dirty state and reports a stale save", [staleApplied, staleReported], [0, 10]);
await commitSave(() => Promise.resolve(), () => { staleApplied++; }, () => {}, () => saveToken === 'B');
same("a save whose content is still current applies normally", staleApplied, 1);

console.log(failed === 0 ? "\nall checks passed" : `\n${failed} check(s) failed`);
process.exit(failed === 0 ? 0 : 1);
