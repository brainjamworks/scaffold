import type { LayoutViewRegistration } from "./layout-view-definition";
import {
  AccordionLayoutView,
  AccordionSectionView,
  accordionSectionFrame,
} from "../accordion/accordion-views";
import {
  EditorialLeadLayoutView,
  EditorialLeadSectionView,
  editorialLeadSectionFrame,
} from "../editorial-lead/editorial-lead-views";
import {
  IllustratedExplanationLayoutView,
  IllustratedExplanationSectionView,
  illustratedExplanationSectionFrame,
} from "../illustrated-explanation/illustrated-explanation-views";
import {
  PaginatedLayoutView,
  PaginatedSectionView,
  paginatedSectionFrame,
} from "../paginated/paginated-views";
import {
  StickyIllustrationLayoutView,
  StickyIllustrationSectionView,
  stickyIllustrationSectionFrame,
} from "../sticky-illustration/sticky-illustration-views";
import { TabsLayoutView, TabsSectionView, tabsSectionFrame } from "../tabs/tabs-views";

export const builtInLayoutAuthoringViews = Object.freeze([
  {
    id: "accordion",
    layout: AccordionLayoutView,
    section: AccordionSectionView,
    sectionFrame: accordionSectionFrame,
  },
  {
    id: "editorial-lead",
    layout: EditorialLeadLayoutView,
    section: EditorialLeadSectionView,
    sectionFrame: editorialLeadSectionFrame,
  },
  {
    id: "illustrated-explanation",
    layout: IllustratedExplanationLayoutView,
    section: IllustratedExplanationSectionView,
    sectionFrame: illustratedExplanationSectionFrame,
  },
  {
    id: "paginated",
    layout: PaginatedLayoutView,
    section: PaginatedSectionView,
    sectionFrame: paginatedSectionFrame,
  },
  {
    id: "sticky-illustration",
    layout: StickyIllustrationLayoutView,
    section: StickyIllustrationSectionView,
    sectionFrame: stickyIllustrationSectionFrame,
  },
  {
    id: "tabs",
    layout: TabsLayoutView,
    section: TabsSectionView,
    sectionFrame: tabsSectionFrame,
  },
] as const satisfies readonly LayoutViewRegistration[]);
