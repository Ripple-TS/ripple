import { readdirSync, readFileSync } from 'node:fs';
import { isBuiltin } from 'node:module';
import { dirname, extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

const package_root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const pkg = JSON.parse(readFileSync(join(package_root, 'package.json'), 'utf8'));
const declared_deps = new Set([
	...Object.keys(pkg.dependencies ?? {}),
	...Object.keys(pkg.peerDependencies ?? {}),
]);

/** @param {string} specifier */
function to_package_name(specifier) {
	if (
		!specifier ||
		specifier.startsWith('.') ||
		specifier.startsWith('/') ||
		specifier.startsWith('#') ||
		specifier.startsWith('virtual:') ||
		isBuiltin(specifier)
	) {
		return null;
	}
	if (specifier.startsWith('@')) {
		const [scope, name] = specifier.split('/');
		return name ? `${scope}/${name}` : null;
	}
	return specifier.split('/')[0];
}

/** @param {string} file_path */
function collect_external_packages(file_path) {
	const code = readFileSync(file_path, 'utf8');
	const kind =
		file_path.endsWith('.d.ts') || file_path.endsWith('.ts') ? ts.ScriptKind.TS : ts.ScriptKind.JS;
	const sf = ts.createSourceFile(file_path, code, ts.ScriptTarget.Latest, false, kind);
	/** @type {Set<string>} */
	const found = new Set();

	/** @param {string} specifier */
	const record = (specifier) => {
		const name = to_package_name(specifier);
		if (name && name !== pkg.name) {
			found.add(name);
		}
	};

	for (const ref of sf.typeReferenceDirectives) {
		record(ref.fileName);
	}

	/** @param {ts.Node} node */
	const visit = (node) => {
		if (
			(ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) &&
			node.moduleSpecifier &&
			ts.isStringLiteral(node.moduleSpecifier)
		) {
			record(node.moduleSpecifier.text);
		} else if (
			ts.isImportEqualsDeclaration(node) &&
			ts.isExternalModuleReference(node.moduleReference) &&
			ts.isStringLiteral(node.moduleReference.expression)
		) {
			record(node.moduleReference.expression.text);
		} else if (
			ts.isImportTypeNode(node) &&
			ts.isLiteralTypeNode(node.argument) &&
			ts.isStringLiteral(node.argument.literal)
		) {
			record(node.argument.literal.text);
		} else if (
			ts.isCallExpression(node) &&
			node.arguments.length >= 1 &&
			ts.isStringLiteral(node.arguments[0])
		) {
			const callee = node.expression;
			if (
				callee.kind === ts.SyntaxKind.ImportKeyword ||
				(ts.isIdentifier(callee) && callee.text === 'require') ||
				(ts.isPropertyAccessExpression(callee) && callee.name.text === 'ssrLoadModule')
			) {
				record(node.arguments[0].text);
			}
		}
		ts.forEachChild(node, visit);
	};
	visit(sf);
	return found;
}

/** @param {string} dir @returns {string[]} */
function list_files(dir) {
	/** @type {string[]} */
	const files = [];
	for (const entry of readdirSync(dir, { withFileTypes: true })) {
		if (entry.name === 'tests') {
			continue;
		}
		const full = join(dir, entry.name);
		if (entry.isDirectory()) {
			files.push(...list_files(full));
		} else if (['.js', '.mjs', '.cjs', '.ts'].includes(extname(entry.name))) {
			files.push(full);
		}
	}
	return files;
}

describe('@ripple-ts/vite-plugin package dependencies', () => {
	it('declares vite and ripple as required peerDependencies', () => {
		expect(pkg.peerDependencies?.vite).toBeTruthy();
		expect(pkg.peerDependencies?.ripple).toBeTruthy();
		expect(pkg.peerDependenciesMeta?.vite?.optional).not.toBe(true);
		expect(pkg.peerDependenciesMeta?.ripple?.optional).not.toBe(true);
	});

	it('declares every external package imported by published runtime and type files', () => {
		const files = ['src', 'types', 'stylex'].flatMap((dir) => list_files(join(package_root, dir)));
		/** @type {string[]} */
		const missing = [];
		for (const file of files) {
			for (const dep of collect_external_packages(file)) {
				if (!declared_deps.has(dep)) {
					missing.push(`${dep} (imported in ${file.slice(package_root.length + 1)})`);
				}
			}
		}
		expect(missing).toEqual([]);
	});
});
