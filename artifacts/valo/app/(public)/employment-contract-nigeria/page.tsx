import { TaskPage } from "@/public-screens/task-page";
import { fixedPageMetadata } from "@/server/page-metadata";

export const generateMetadata = () => fixedPageMetadata("/employment-contract-nigeria");

export default function StartPage() {
  return <TaskPage task="hire" path="/employment-contract-nigeria" />;
}
