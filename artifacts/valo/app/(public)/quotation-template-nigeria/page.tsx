import { TaskPage } from "@/public-screens/task-page";
import { fixedPageMetadata } from "@/server/page-metadata";

export const generateMetadata = () => fixedPageMetadata("/quotation-template-nigeria");

export default function StartPage() {
  return <TaskPage task="quotation" path="/quotation-template-nigeria" />;
}
