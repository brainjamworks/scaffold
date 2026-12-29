import { Extension } from "@tiptap/core";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import type { Transaction } from "@tiptap/pm/state";
import { Plugin } from "@tiptap/pm/state";
import { AttrStep, ReplaceAroundStep, ReplaceStep, type Step } from "@tiptap/pm/transform";

import { isUnavailableContentCompatibilityRootType } from "@/document/model/establishment/unavailable-content-compatibility-root";

interface TrackedSplitPair {
  readonly firstPos: number | null;
  readonly secondPos: number | null;
  readonly originalId: string | null;
  readonly originalLabel: string | null;
}

export const SemanticLabel = Extension.create({
  name: "semanticLabel",

  addGlobalAttributes() {
    const semanticLabelNodeTypes = this.extensions
      .filter(
        (extension) =>
          extension.type === "node" &&
          extension.name !== "text" &&
          !isUnavailableContentCompatibilityRootType(extension.name),
      )
      .map(({ name }) => name);

    return [
      {
        types: semanticLabelNodeTypes,
        attributes: {
          semanticLabel: {
            default: null,
            rendered: false,
            keepOnSplit: false,
          },
        },
      },
    ];
  },

  addProseMirrorPlugins() {
    const uniqueIdExtension = this.editor?.extensionManager.extensions.find(
      (extension) => extension.name === "uniqueID",
    );
    const idAttributeName =
      typeof uniqueIdExtension?.options?.attributeName === "string"
        ? uniqueIdExtension.options.attributeName
        : "id";

    return [
      new Plugin({
        appendTransaction(transactions, _oldState, newState) {
          if (!transactions.some((transaction) => transaction.docChanged)) return null;
          if (transactions.some((transaction) => Boolean(transaction.getMeta("history$")))) {
            return null;
          }

          const desiredLabelByPos = new Map<number, string | null>();
          collectSplitLabelAdjustments(
            transactions,
            newState.doc,
            idAttributeName,
            desiredLabelByPos,
          );
          collectUniqueIdTransferAdjustments(transactions, idAttributeName, desiredLabelByPos);
          if (desiredLabelByPos.size === 0) return null;

          const tr = newState.tr;
          for (const [pos, desiredLabel] of desiredLabelByPos) {
            const node = tr.doc.nodeAt(pos);
            if (!node?.type.spec.attrs?.["semanticLabel"]) continue;
            const currentLabel = readSemanticLabel(node);
            if (currentLabel === desiredLabel) continue;
            tr.setNodeAttribute(pos, "semanticLabel", desiredLabel);
          }
          return tr.steps.length > 0 ? tr : null;
        },
      }),
    ];
  },
});

function collectSplitLabelAdjustments(
  transactions: readonly Transaction[],
  finalDoc: ProseMirrorNode,
  idAttributeName: string,
  desiredLabelByPos: Map<number, string | null>,
): void {
  let pairs: TrackedSplitPair[] = [];

  for (const transaction of transactions) {
    for (const [stepIndex, step] of transaction.steps.entries()) {
      if (pairs.length > 0) {
        pairs = pairs.map((pair) => ({
          ...pair,
          firstPos: pair.firstPos === null ? null : mapNodeStartPos(pair.firstPos, step),
          secondPos: pair.secondPos === null ? null : mapNodeStartPos(pair.secondPos, step),
        }));
      }

      if (!isBlockSplitStep(step)) continue;
      const docBeforeStep = transaction.docs[stepIndex];
      if (!docBeforeStep) continue;
      const depth = step.slice.openStart;
      const $before = docBeforeStep.resolve(step.from);

      for (let level = 0; level < depth; level += 1) {
        const ancestorDepth = $before.depth - level;
        if (ancestorDepth < 1) break;
        const firstPos = $before.before(ancestorDepth);
        const secondPos = step.from + depth + (depth - 1 - level);
        const originalNode = docBeforeStep.nodeAt(firstPos);
        if (!originalNode?.type.spec.attrs?.["semanticLabel"]) continue;
        pairs.push({
          firstPos,
          secondPos,
          originalId: readNodeId(originalNode, idAttributeName),
          originalLabel: readSemanticLabel(originalNode),
        });
      }
    }
  }

  for (const pair of pairs) {
    if (pair.firstPos === null || pair.secondPos === null) continue;
    const firstNode = finalDoc.nodeAt(pair.firstPos);
    const secondNode = finalDoc.nodeAt(pair.secondPos);
    if (!firstNode || !secondNode) continue;

    const firstId = readNodeId(firstNode, idAttributeName);
    const secondId = readNodeId(secondNode, idAttributeName);

    if (pair.originalId !== null && secondId === pair.originalId && firstId !== pair.originalId) {
      desiredLabelByPos.set(pair.firstPos, null);
      if (pair.originalLabel !== null) {
        desiredLabelByPos.set(pair.secondPos, pair.originalLabel);
      }
    } else if (
      pair.originalId !== null &&
      firstId === pair.originalId &&
      secondId !== pair.originalId
    ) {
      desiredLabelByPos.set(pair.secondPos, null);
      if (pair.originalLabel !== null) {
        desiredLabelByPos.set(pair.firstPos, pair.originalLabel);
      }
    } else {
      desiredLabelByPos.set(pair.secondPos, null);
    }
  }
}

function collectUniqueIdTransferAdjustments(
  transactions: readonly Transaction[],
  idAttributeName: string,
  desiredLabelByPos: Map<number, string | null>,
): void {
  for (const [txIndex, transaction] of transactions.entries()) {
    if (!transaction.getMeta("__uniqueIDTransaction")) continue;

    const modifiedPositions = collectModifiedNodePositions(transaction);
    if (modifiedPositions.length === 0) continue;

    const remainingTransactions = transactions.slice(txIndex + 1);
    const reassigned: Array<{
      readonly finalPos: number;
      readonly lostId: string;
      readonly lostLabel: string | null;
    }> = [];
    const transferredTargetsById = new Map<string, number>();

    for (const pos of modifiedPositions) {
      const beforeNode = transaction.before.nodeAt(pos);
      const afterNode = transaction.doc.nodeAt(pos);
      if (!beforeNode || !afterNode) continue;

      const finalPos = mapNodeStartAcrossTransactions(pos, remainingTransactions);
      if (finalPos === null) continue;

      const beforeId = readNodeId(beforeNode, idAttributeName);
      const afterId = readNodeId(afterNode, idAttributeName);

      if (beforeId !== null && afterId !== beforeId) {
        reassigned.push({
          finalPos,
          lostId: beforeId,
          lostLabel: readSemanticLabel(beforeNode),
        });
      } else if (afterId !== null && (beforeId === null || beforeId === afterId)) {
        transferredTargetsById.set(afterId, finalPos);
      }
    }

    for (const entry of reassigned) {
      desiredLabelByPos.set(entry.finalPos, null);
      if (entry.lostLabel === null) continue;
      const targetPos = transferredTargetsById.get(entry.lostId);
      if (targetPos !== undefined && targetPos !== entry.finalPos) {
        desiredLabelByPos.set(targetPos, entry.lostLabel);
      }
    }
  }
}

function collectModifiedNodePositions(transaction: Transaction): readonly number[] {
  const positions = new Set<number>();
  for (const step of transaction.steps) {
    if (step instanceof ReplaceAroundStep) {
      positions.add(step.from);
    } else if (step instanceof AttrStep) {
      positions.add(step.pos);
    } else if (isInPlaceLeafReplacement(step)) {
      positions.add(step.from);
    }
  }
  return [...positions];
}

function mapNodeStartAcrossTransactions(
  pos: number,
  transactions: readonly Transaction[],
): number | null {
  let current: number | null = pos;
  for (const transaction of transactions) {
    for (const step of transaction.steps) {
      if (current === null) return null;
      current = mapNodeStartPos(current, step);
    }
  }
  return current;
}

function mapNodeStartPos(pos: number, step: Step): number | null {
  if (
    step instanceof ReplaceAroundStep &&
    step.from === pos &&
    step.gapFrom === pos + 1 &&
    step.insert === 1
  ) {
    return pos;
  }
  if (isInPlaceLeafReplacement(step) && step.from === pos) {
    return pos;
  }
  const mapped = step.getMap().mapResult(pos, 1);
  return mapped.deleted ? null : mapped.pos;
}

function isInPlaceLeafReplacement(step: Step): step is ReplaceStep {
  return (
    step instanceof ReplaceStep &&
    step.to === step.from + 1 &&
    step.slice.openStart === 0 &&
    step.slice.openEnd === 0 &&
    step.slice.content.childCount === 1 &&
    step.slice.size === 1
  );
}

function isBlockSplitStep(step: Step): step is ReplaceStep {
  return (
    step instanceof ReplaceStep &&
    "structure" in step &&
    step.structure === true &&
    step.from <= step.to &&
    step.slice.openStart >= 1 &&
    step.slice.openStart === step.slice.openEnd &&
    step.slice.content.childCount === 2
  );
}

function readNodeId(node: ProseMirrorNode, attributeName: string): string | null {
  const value = node.attrs[attributeName];
  return typeof value === "string" && value.length > 0 ? value : null;
}

function readSemanticLabel(node: ProseMirrorNode): string | null {
  const value = node.attrs["semanticLabel"];
  return typeof value === "string" ? value : null;
}
