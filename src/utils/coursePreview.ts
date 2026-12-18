export function getPreviewPageContent(content: string, pageLimit: number): string {
  if (pageLimit <= 0) return '';
  const pages = content.split(/(?=\[Page \d+\])/g);
  if (pages.length <= 1) return content.slice(0, 2_000);
  return pages.filter((page) => {
    const pageNumber = Number(page.match(/^\[Page (\d+)\]/)?.[1]);
    return Number.isInteger(pageNumber) && pageNumber <= pageLimit;
  }).join('').trim();
}
