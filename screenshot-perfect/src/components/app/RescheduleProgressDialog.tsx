import {
  GenerationProgress,
  subscribeRescheduleProgress,
  type RescheduleProgressPayload,
  type RescheduleStageId,
} from "./GenerationProgress";

export { subscribeRescheduleProgress, type RescheduleProgressPayload, type RescheduleStageId };

/**
 * Backwards-compatible wrapper rendering the minimal GenerationProgress component.
 * Avoids large blocking modal dialogs that lock the screen.
 */
export function RescheduleProgressDialog({
  isOpen,
  onClose,
  isPending,
  error,
  isSuccess,
  pendingNotice,
}: {
  isOpen: boolean;
  onClose: () => void;
  isPending: boolean;
  error?: string | null;
  isSuccess?: boolean;
  pendingNotice?: string | null;
}) {
  if (!isOpen && !isPending && !error && !isSuccess) {
    return null;
  }

  return (
    <div className="mb-4">
      <GenerationProgress
        title="Rescheduling timetable…"
        statusText={pendingNotice || undefined}
        isPending={isPending}
        isSuccess={isSuccess}
        successMessage="Timetable rescheduled and verified with C++ solver."
        error={error}
        onRetry={onClose}
        onDismiss={onClose}
      />
    </div>
  );
}
