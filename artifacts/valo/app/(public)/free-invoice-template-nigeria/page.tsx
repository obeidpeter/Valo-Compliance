import { TaskPage } from "@/public-screens/task-page";
import { fixedPageMetadata } from "@/server/page-metadata";

export const generateMetadata = () => fixedPageMetadata("/free-invoice-template-nigeria");

export default function StartPage() {
  return <TaskPage task="invoice" path="/free-invoice-template-nigeria" />;
}
