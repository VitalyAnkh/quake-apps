/* eslint jsdoc/require-jsdoc: off */

import * as acorn from "acorn";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

function visit(node, functionDepth, gettextCalls) {
    if (!node || typeof node.type !== "string") {
        return;
    }

    const nextFunctionDepth =
        node.type === "FunctionDeclaration" ||
        node.type === "FunctionExpression" ||
        node.type === "ArrowFunctionExpression"
            ? functionDepth + 1
            : functionDepth;

    if (
        node.type === "CallExpression" &&
        node.callee.type === "Identifier" &&
        node.callee.name === "_" &&
        functionDepth === 0
    ) {
        gettextCalls.push(node.loc.start.line);
    }

    for (const value of Object.values(node)) {
        if (Array.isArray(value)) {
            value.forEach((child) =>
                visit(child, nextFunctionDepth, gettextCalls)
            );
            continue;
        }

        if (value && typeof value.type === "string") {
            visit(value, nextFunctionDepth, gettextCalls);
        }
    }
}

describe("preferences i18n", () => {
    it("does not call gettext while importing preference helper modules", () => {
        const source = readFileSync("src/prefs-profile-dialog.js", "utf8");
        const ast = acorn.parse(source, {
            ecmaVersion: "latest",
            locations: true,
            sourceType: "module",
        });
        const gettextCalls = [];

        visit(ast, 0, gettextCalls);

        assert.deepEqual(gettextCalls, []);
    });
});
