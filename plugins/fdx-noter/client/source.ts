import { defineAttachmentSource } from "@getpaseo/plugin";
import { searchRpc } from "../shared/contracts";
import { messages } from "./i18n";

export const SOURCE_ID = "annotations";

/**
 * Chips need a registered source, and a source always appears in the composer's
 * attachment menu. Its picker searches earlier replies (server/search.ts).
 */
export const annotationSource = defineAttachmentSource({
  id: SOURCE_ID,
  title: messages.message("source.title"),
  icon: "Quote",
  pickerTitle: messages.message("source.pickerTitle"),
  searchPlaceholder: messages.message("source.searchPlaceholder"),
  search: searchRpc,
});
