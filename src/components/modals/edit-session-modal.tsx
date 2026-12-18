
'use client';

import AccessBarriersField from '@/components/AccessBarriersField';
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
import { keepsSessionData } from '@/lib/goal-constants/behavior';
import { convertsCountsToTrials } from '@/lib/count-to-trials';
import { getGoalTypeDef } from '@/lib/goal-types';
import { freshGoalData } from '@/lib/data-entry-session';
import { formatDate, goalTypeLabel, parseDateOnly } from '@/lib/helpers';
import { sessionMinutes } from '@/lib/student-overview';
import { withIntelligibilitySettings } from '@/lib/intelligibility';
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
  // The form's copy is read first: re-entering a goal in its new type (below) replaces that goal's header there.
  const studentGoals = students.find(s => s.id === currentSession?.studentId)?.goals ?? [];
  const goalHeaders: Goal[] = formData.originalGoalHeaders?.length
    ? formData.originalGoalHeaders
    : currentSession?.originalGoalHeaders?.length ? currentSession.originalGoalHeaders : studentGoals;

  // A goal whose type was changed (Edit Goal) after this session was saved: the session keeps the type it was
  // recorded as, so its inputs are the old type's. The goal as it is now, when its type differs; else undefined.
  const changedTypeGoal = (header: Goal): Goal | undefined => {
    const current = studentGoals.find(g => g.id === header.id);
    if (!current) return undefined;
    return captureTypeOf(current) !== captureTypeOf(header) || goalTypeLabel(current) !== goalTypeLabel(header) ? current : undefined;
  };
  // A goal switched between methods recorded by the same tool (Behavior Frequency to Communication Count, ...):
  // the session's data reads the same either way, so it is shown as the goal is now, with nothing to re-enter.
  // The same goes for a count converted to trials (count-to-trials.ts) whose goal went back to the count: the
  // session kept its count beside the trials, so it is shown as the count again.
  const headerFor = (header: Goal, data?: Record<string, unknown>): Goal => {
    const current = studentGoals.find(g => g.id === header.id);
    if (!current) return header;
    if (keepsSessionData(captureTypeOf(header), captureTypeOf(current))) return current;
    const backToCount = data?.countConverted !== undefined && data.count !== undefined && convertsCountsToTrials(captureTypeOf(current), captureTypeOf(header));
    return backToCount ? current : header;
  };
  // Goals re-entered in their new type in this form, with what they were before, so the change can be undone.
  const [reentered, setReentered] = useState<Record<string, { header: Goal; data: Record<string, unknown> | undefined }>>({});
  // The button pressed is replaced by the other note's button; focus moves there instead of falling to the dialog.
  const [focusAfterSwitch, setFocusAfterSwitch] = useState<string | null>(null);
  useEffect(() => {
    if (!focusAfterSwitch) return;
    document.getElementById(focusAfterSwitch)?.focus();
    setFocusAfterSwitch(null);
  }, [focusAfterSwitch, formData]);

  // Replaces a goal's recorded data with blank inputs of the goal's current type, to enter this session again
  // in that type. Nothing is stored until Save Changes.
  const reenterInNewType = (header: Goal, current: Goal) => {
    const old = formData.goals?.find(g => g.goalId === header.id);
    setReentered(r => ({ ...r, [header.id]: { header, data: old?.data } }));
    setFocusAfterSwitch(`keep-old-type-${header.id}`);
    setFormData(prev => ({
      ...prev,
      originalGoalHeaders: goalHeaders.map(h => (h.id === header.id ? current : h)),
      goals: prev.goals?.map(g => (g.goalId === header.id ? { ...g, goalName: current.name, goalType: current.type, data: freshGoalData(current) } : g)),
    }));
  };
  const undoReenter = (goalId: string) => {
    const before = reentered[goalId];
    if (!before) return;
    setFormData(prev => ({
      ...prev,
      originalGoalHeaders: goalHeaders.map(h => (h.id === goalId ? before.header : h)),
      goals: prev.goals?.map(g => (g.goalId === goalId ? { ...g, goalName: before.header.name, goalType: before.header.type, data: before.data ?? {} } : g)),
    }));
    setReentered(r => { const next = { ...r }; delete next[goalId]; return next; });
    setFocusAfterSwitch(`reenter-new-type-${goalId}`);
  };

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
      setReentered({});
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
        const recordedAs = goalHeaders.find(h => h.id === g.goalId);
        const goal = recordedAs && headerFor(recordedAs, g.data);
        return goal ? { ...g, data: withIntelligibilitySettings(recordedAs, getGoalTypeDef(goal).finalizeData(g.data || {})) } : g;
    });
    // A goal shown as it is now (headerFor) is saved that way too, so the session is read with the inputs it was
    // edited with. Sessions without their goal list (imported) keep reading the student's goals.
    const hasHeaders = !!formData.originalGoalHeaders?.length || !!currentSession.originalGoalHeaders?.length;
    const originalGoalHeaders = hasHeaders
      ? goalHeaders.map(h => headerFor(h, formData.goals?.find(g => g.goalId === h.id)?.data))
      : formData.originalGoalHeaders;

    const dataToUpdate: Partial<SessionData> = {
        ...formData,
        goals,
        ...(originalGoalHeaders !== undefined ? { originalGoalHeaders } : {}),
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

                <AccessBarriersField
                    value={formData.accessBarriers}
                    onChange={(next) => setFormData(prev => ({ ...prev, accessBarriers: next }))}
                    idSuffix="edit-session"
                />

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
                                    const recordedAs = goalHeaders.find(og => og.id === sessionGoal.goalId);
                                    if (!recordedAs) return null;
                                    const originalGoal = headerFor(recordedAs, sessionGoal.data);
                                    const newTypeGoal = changedTypeGoal(originalGoal);
                                    const wasReentered = !!reentered[sessionGoal.goalId];

                                    return (
                                        <div key={sessionGoal.goalId} className="space-y-2">
                                        {newTypeGoal && (
                                          <div role="note" className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-amber-500/50 bg-amber-500/10 p-2 text-sm">
                                            <span>
                                              This goal is now <span className="font-medium">{goalTypeLabel(newTypeGoal)}</span>. This session was recorded as {goalTypeLabel(originalGoal)}, so it shows that type&apos;s inputs.
                                            </span>
                                            <Button id={`reenter-new-type-${sessionGoal.goalId}`} type="button" size="sm" variant="outline" onClick={() => reenterInNewType(originalGoal, newTypeGoal)}>
                                              Re-enter as {goalTypeLabel(newTypeGoal)}
                                            </Button>
                                          </div>
                                        )}
                                        {wasReentered && (
                                          <div role="note" className="flex flex-wrap items-center justify-between gap-2 rounded-md border p-2 text-sm">
                                            <span>Enter this session&apos;s data as {goalTypeLabel(originalGoal)}. The {goalTypeLabel(reentered[sessionGoal.goalId].header)} data is replaced when you save.</span>
                                            <Button id={`keep-old-type-${sessionGoal.goalId}`} type="button" size="sm" variant="ghost" onClick={() => undoReenter(sessionGoal.goalId)}>
                                              Keep the {goalTypeLabel(reentered[sessionGoal.goalId].header)} data
                                            </Button>
                                          </div>
                                        )}
                                        <GoalDataInputComponent
                                        key={`${sessionGoal.goalId}-${goalTypeLabel(originalGoal)}`}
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
                                        </div>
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
