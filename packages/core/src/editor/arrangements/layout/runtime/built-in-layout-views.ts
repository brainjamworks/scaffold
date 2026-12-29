import type { LayoutRuntimeViewRegistration } from "./layout-view-definition";
import {
  AccordionLayoutRuntimeView,
  AccordionSectionRuntimeView,
  accordionRuntimeSectionFrame,
} from "../accordion/accordion-runtime-views";
import {
  EditorialLeadLayoutRuntimeView,
  EditorialLeadSectionRuntimeView,
  editorialLeadRuntimeSectionFrame,
} from "../editorial-lead/editorial-lead-runtime-views";
import {
  IllustratedExplanationLayoutRuntimeView,
  IllustratedExplanationSectionRuntimeView,
  illustratedExplanationRuntimeSectionFrame,
} from "../illustrated-explanation/illustrated-explanation-runtime-views";
import {
  PaginatedLayoutRuntimeView,
  PaginatedSectionRuntimeView,
  paginatedRuntimeSectionFrame,
} from "../paginated/paginated-runtime-views";
import {
  StickyIllustrationLayoutRuntimeView,
  StickyIllustrationSectionRuntimeView,
  stickyIllustrationRuntimeSectionFrame,
} from "../sticky-illustration/sticky-illustration-runtime-views";
import {
  TabsLayoutRuntimeView,
  TabsSectionRuntimeView,
  tabsRuntimeSectionFrame,
} from "../tabs/tabs-runtime-views";

export const builtInLayoutRuntimeViews = Object.freeze([
  {
    id: "accordion",
    component: AccordionLayoutRuntimeView,
    sectionComponent: AccordionSectionRuntimeView,
    sectionFrame: accordionRuntimeSectionFrame,
  },
  {
    id: "editorial-lead",
    component: EditorialLeadLayoutRuntimeView,
    sectionComponent: EditorialLeadSectionRuntimeView,
    sectionFrame: editorialLeadRuntimeSectionFrame,
  },
  {
    id: "illustrated-explanation",
    component: IllustratedExplanationLayoutRuntimeView,
    sectionComponent: IllustratedExplanationSectionRuntimeView,
    sectionFrame: illustratedExplanationRuntimeSectionFrame,
  },
  {
    id: "paginated",
    component: PaginatedLayoutRuntimeView,
    sectionComponent: PaginatedSectionRuntimeView,
    sectionFrame: paginatedRuntimeSectionFrame,
  },
  {
    id: "sticky-illustration",
    component: StickyIllustrationLayoutRuntimeView,
    sectionComponent: StickyIllustrationSectionRuntimeView,
    sectionFrame: stickyIllustrationRuntimeSectionFrame,
  },
  {
    id: "tabs",
    component: TabsLayoutRuntimeView,
    sectionComponent: TabsSectionRuntimeView,
    sectionFrame: tabsRuntimeSectionFrame,
  },
] as const satisfies readonly LayoutRuntimeViewRegistration[]);
