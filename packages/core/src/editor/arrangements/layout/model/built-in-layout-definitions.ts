import { accordionLayoutDefinition } from "../accordion/accordion-definition";
import { editorialLeadLayoutDefinition } from "../editorial-lead/editorial-lead-definition";
import { illustratedExplanationLayoutDefinition } from "../illustrated-explanation/illustrated-explanation-definition";
import { paginatedLayoutDefinition } from "../paginated/paginated-definition";
import { stickyIllustrationLayoutDefinition } from "../sticky-illustration/sticky-illustration-definition";
import { tabsLayoutDefinition } from "../tabs/tabs-definition";
import type { LayoutDefinition } from "./layout-definition";
import { createLayoutRegistry } from "./layout-registry";

export const builtInLayoutDefinitions: readonly LayoutDefinition[] = Object.freeze([
  accordionLayoutDefinition,
  editorialLeadLayoutDefinition,
  illustratedExplanationLayoutDefinition,
  paginatedLayoutDefinition,
  stickyIllustrationLayoutDefinition,
  tabsLayoutDefinition,
]);

export const builtInLayoutRegistry = createLayoutRegistry(builtInLayoutDefinitions);
