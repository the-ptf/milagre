/**
 * A cached page's file name, from its whole content: the web view keeps serving a file:// page it loaded before under
 * the same name, so a page whose helper scripts changed in an update must get a new name.
 */
export function pageFileName(prefix: string, id: string, page: string): string {
  let hash = 5381;
  for (let index = 0; index < page.length; index++) hash = (hash * 33) ^ page.charCodeAt(index);
  return `${prefix}-${id}-${(hash >>> 0).toString(36)}.html`;
}
