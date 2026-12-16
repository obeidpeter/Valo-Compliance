import { TaskPage } from "@/public-screens/task-page";
import { fixedPageMetadata } from "@/server/page-metadata";

export const generateMetadata = () => fixedPageMetadata("/nafdac-preparation");

export default function StartPage() {
  return <TaskPage task="product" path="/nafdac-preparation" />;
}
