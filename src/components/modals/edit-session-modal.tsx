
'use client';

import React, { useState, useEffect, useRef } from 'react';
import GenericModal from './generic-modal';
import { SessionDateProvider } from '@/components/forms/session-date-context';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { TimePicker } from '@/components/ui/time-picker';
import { Textarea } from '@/components/ui/textarea';
import { DatePicker } from '@/components/ui/date-picker';
import { useStudentData } from '@/hooks/use-student-data';
import type { SessionData, Goal, GoalDataUpdater } from '@/lib/types';
import { Label } from '@/components/ui/label';
import { useToast } from '@/hooks/use-toast';
import { GOAL_TYPE_FIELDS, captureTypeOf } from '@/lib/goal-constants';
import { getGoalTypeDef } from '@/lib/goal-types';
import { freshGoalData } from '@/lib/data-entry-session';
import { formatDate, parseDateOnly } from '@/lib/helpers';
import { sessionMinutes } from '@/lib/student-overview';
import ServiceMinutesField from '@/components/ServiceMinutesField';
import { format, parse } from 'date-fns';

// The form keeps the date as a local 'yyyy-MM-dd' (an ISO date string would be read as UTC midnight and show
// the day before west of UTC).
const toLocalDay = (date: Date) => format(date, 'yyyy-MM-dd');
const fromLocalDay = (day: string) => parse(day, 'yyyy-MM-dd', new Date());


interface EditSessionModalProps {
  sessionToEdit: SessionData | null;
}

import { LazyBoundary, retryableLazy } from '@/components/ui/lazy-boundary';

const GoalDataInputComponent = retryableLazy(() => import('@/components/forms/goal-data-input'));

export default function EditSessionModal({ sessionToEdit }: EditSessionModalProps) {
  const {
    sessions,
    students,
    closeEditSessionModal,
    updateSession,
    loading: dataLoading
  } = useStudentData();
  const [isSubmitting, setIsSubmitting] = useState(false);
  const { toast } = useToast();

  const currentSession = sessions.find(s => s.sessionId === sessionToEdit?.sessionId) || null;

  const [formData, setFormData] = useState<Partial<SessionData>>({});

  // Older or imported sessions may lack the goal list they were recorded with; fall back to the student's goals.
  // (Imported sessions have an empty list.)
  const goalHeaders: Goal[] = currentSession?.originalGoalHeaders?.length
    ? currentSession.originalGoalHeaders
    : students.find(s => s.id === currentSession?.studentId)?.goals ?? [];

  // The form is filled when a session is opened for editing, not each time the stored list is reloaded (a save in another
  // tab reloads it, giving the same session as a new object), which would throw away what has been edited so far.
  const sessionId = currentSession?.sessionId;
  const currentSessionRef = useRef(currentSession);
  currentSessionRef.current = currentSession;
  useEffect(() => {
    const session = currentSessionRef.current;
    if (session) {
      // Left empty if the date can't be read.
      const parsed = session.date ? parseDateOnly(session.date) : null;
      setFormData({
        ...session,
        goals: session.goals ?? [],
        date: parsed && !isNaN(parsed.getTime()) ? toLocalDay(parsed) : undefined,
      });
    }
  }, [sessionId]);


  const handleInputChange = (field: keyof Pick<SessionData, 'activity' | 'notes' | 'time' | 'endTime'>, value: string) => {
    setFormData(prev => ({ ...prev, [field]: value }));
  };

  const handleDateChange = (date: Date | undefined) => {
    setFormData(prev => ({ ...prev, date: date ? toLocalDay(date) : undefined }));
  };

  const handleGoalDataChange = (goalId: string, updatedFieldName: string, goalData: GoalDataUpdater) => {
    setFormData(prev => {
      const goalHeader = goalHeaders.find(og => og.id === goalId);
      const fallback = goalHeader ? (GOAL_TYPE_FIELDS[captureTypeOf(goalHeader)] || {}) : {};
      const updatedGoals = prev.goals?.map(g => {
        if (g.goalId !== goalId) return g;
        const currentData = g.data || fallback;
        const resolved = typeof goalData === 'function' ? goalData(currentData) : goalData;
        if (resolved === currentData) return g;
        // Marked as worked on, as Data Entry does, so an edited 0 or a rating left at 3 still counts in reports.
        return { ...g, data: { ...resolved, recorded: true } };
      }) || [];
      return { ...prev, goals: updatedGoals };
    });
  };

  const handleSubmit = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!currentSession || !formData.date) {
        toast({ title: "Error", description: "Session data or date is missing.", variant: "destructive" });
        return;
    }
    setIsSubmitting(true);

    // The local day at the session's start time (midnight when no time was entered).
    const localDateTime = fromLocalDay(formData.date);
    const [hours, minutes] = (formData.time || '').split(':').map(Number);
    if (Number.isFinite(hours) && Number.isFinite(minutes)) localDateTime.setHours(hours, minutes, 0, 0);
    if (isNaN(localDateTime.getTime())) {
        toast({ title: "Error", description: "The session date couldn't be read.", variant: "destructive" });
        setIsSubmitting(false);
        return;
    }
    const finalDateISO = localDateTime.toISOString();

    // Like saving in Data Entry: a timer left running (a behavior's, or a custom latency goal's cue) is stopped and
    // its time stored. Data without the timer's records (an imported session's totals) is left as it is.
    const goals = formData.goals?.map(g => {
        const goal = goalHeaders.find(h => h.id === g.goalId);
        return goal ? { ...g, data: getGoalTypeDef(goal).finalizeData(g.data || {}) } : g;
    });

    const dataToUpdate: Partial<SessionData> = {
        ...formData,
        goals,
        date: finalDateISO,
    };

    try {
      const saved = await updateSession(currentSession.sessionId, dataToUpdate);
      // If it couldn't be saved (storage full), the edits stay open so they aren't lost.
      if (saved) closeEditSessionModal();
    } finally {
      setIsSubmitting(false);
    }
  };

  if (!currentSession) return null;

  return (
    <GenericModal
      isOpen={!!currentSession}
      onClose={closeEditSessionModal}
      title={`Edit Session for ${currentSession.studentName}`}
      description={`Session on ${formatDate(currentSession.date)}`}
      size="xl"
      initialFocus="window"
    >
      <form
        onSubmit={handleSubmit}
        onKeyDown={(e) => {
          if (e.ctrlKey && e.key === 'Enter') {
            e.preventDefault();
            e.stopPropagation();
            handleSubmit();
          }
        }}
        className="space-y-4"
      >
        {/* One plain scrolling area for the whole form (every goal in the session included). The styled ScrollArea
            only scrolls with a fixed height: with just a maximum it cut the goals off, so only the first could be seen. */}
        <div className="max-h-[60vh] overflow-y-auto overscroll-contain">
            <div className="space-y-4 p-4">
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                    <div>
                        <Label htmlFor="sessionDateEdit">Session Date</Label>
                        <DatePicker
                            id="sessionDateEdit"
                            date={formData.date ? fromLocalDay(formData.date) : undefined}
                            setDate={handleDateChange}
                        />
                    </div>
                    <div>
                        <Label htmlFor="sessionTimeEdit">Start Time</Label>
                        <TimePicker id="sessionTimeEdit" value={formData.time || ''} onChange={(v) => handleInputChange('time', v)} />
                    </div>
                     <div>
                        <Label htmlFor="sessionEndTimeEdit">End Time</Label>
                        <TimePicker id="sessionEndTimeEdit" value={formData.endTime || ''} onChange={(v) => handleInputChange('endTime', v)} />
                    </div>
                </div>

                <div>
                    <Label>Service Minutes</Label>
                    <ServiceMinutesField
                        duration={sessionMinutes({ time: formData.time ?? '', endTime: formData.endTime })}
                        value={formData.serviceMinutes}
                        onChange={(next) => setFormData(prev => ({ ...prev, serviceMinutes: next }))}
                        idSuffix="edit-session"
                    />
                </div>

                <div>
                    <Label htmlFor="sessionActivityEdit">Activity</Label>
                    <Input
                    id="sessionActivityEdit"
                    placeholder="Describe the session activity"
                    value={formData.activity || ''}
                    onChange={(e) => handleInputChange('activity', e.target.value)}
                    />
                </div>

                <SessionDateProvider date={formData.date ? fromLocalDay(formData.date) : undefined}>
                <LazyBoundary label="Goal data inputs">
                <React.Suspense fallback={<div>Loading Goal Inputs...</div>}>
                    {formData.goals && formData.goals.length > 0 && (
                        <div className="rounded-md border p-2">
                            <div className="space-y-3">
                                {formData.goals.map((sessionGoal) => {
                                    const originalGoal = goalHeaders.find(og => og.id === sessionGoal.goalId);
                                    if (!originalGoal) return null;

                                    return (
                                        <GoalDataInputComponent
                                        key={sessionGoal.goalId}
                                        id={`edit-session-goal-${sessionGoal.goalId}`}
                                        goal={originalGoal}
                                        data={sessionGoal.data || freshGoalData(originalGoal)}
                                        onChange={(fieldName,newData) => handleGoalDataChange(sessionGoal.goalId, fieldName,newData)}
                                        isArchived={originalGoal.isArchived}
                                        studentName={currentSession.studentName}
                                        studentId={currentSession.studentId}
                                        excludeSessionId={currentSession.sessionId}
                                        studentIep={students.find(s => s.id === currentSession.studentId)?.iep}
                                        />
                                    );
                                })}
                            </div>
                        </div>
                    )}
                </React.Suspense>
                </LazyBoundary>
                </SessionDateProvider>

                <div>
                    <Label htmlFor="sessionNotesEdit">General Notes</Label>
                    <Textarea
                    id="sessionNotesEdit"
                    placeholder="Any additional observations or notes"
                    value={formData.notes || ''}
                    onChange={(e) => handleInputChange('notes', e.target.value)}
                    rows={3}
                    />
                </div>
            </div>
        </div>

        <div className="flex justify-end gap-2 pt-4 border-t p-4">
          <Button type="button" variant="outline" onClick={closeEditSessionModal} disabled={isSubmitting || dataLoading}>
            Cancel
          </Button>
          <Button type="submit" disabled={isSubmitting || dataLoading}>
            {isSubmitting || dataLoading ? 'Saving...' : 'Save Changes'}
          </Button>
        </div>
      </form>
    </GenericModal>
  );
}
