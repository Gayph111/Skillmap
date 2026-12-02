import { Suspense } from "react";
import Application from "@/components/application";
export default function Page() {
  return (
    <Suspense
      fallback={
        <div className="page-loading">
          <span className="spinner" /> Загружаем обучение…
        </div>
      }
    >
      <Application />
    </Suspense>
  );
}
