import { TaskPage } from "@/public-screens/task-page";
import { fixedPageMetadata } from "@/server/page-metadata";

export const generateMetadata = () => fixedPageMetadata("/business-registration-nigeria");

export default function StartPage() {
  return <TaskPage task="registration" path="/business-registration-nigeria" />;
}
