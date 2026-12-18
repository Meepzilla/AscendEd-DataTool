
'use client';

import React, { useEffect, useRef, useState, Suspense } from 'react';
import { LazyBoundary, retryableLazy } from '@/components/ui/lazy-boundary';
import { useRouter, useSearchParams } from 'next/navigation';
import { useStudentData } from '@/hooks/use-student-data';
import type { Student, Goal } from '@/lib/types';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Avatar, AvatarFallback } from '@/components/ui/avatar';
import { Trash2, PlusCircle, Info, Target, Edit3, CheckSquare, Archive, ArchiveRestore, Upload, Download, ArrowLeft, BarChart2, MoreHorizontal } from 'lucide-react';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { formatDate, formatDateOnly } from '@/lib/helpers';
import { captureTypeOf } from '@/lib/goal-constants';
import { profileGoalFilter, profileGoalSummary, type ProfileGoalFilter } from '@/lib/profile-goal-summary';
import { profileSwitchList } from '@/lib/profile-students';
import { cn } from '@/lib/utils';
import { Skeleton } from '@/components/ui/skeleton';
import { Badge } from '@/components/ui/badge';
import Link from 'next/link';
import CsvExportWarning from '@/components/CsvExportWarning';
import { useToast } from '@/hooks/use-toast';
import { dataEntryLink, onOpenStudent, openedStudentId, openStudentProfile, STUDENT_PROFILE_PATH, studentReportLink } from '@/lib/student-nav';

import ProfileGlance from '@/components/student-profile/ProfileGlance';
import ProfileGoalCard from '@/components/student-profile/ProfileGoalCard';
import StudentSwitcher from '@/components/student-profile/StudentSwitcher';
import { CommunicationModes, RecentSessions } from '@/components/student-profile/ProfileSidePanel';
import { DataLoadWarning } from '@/components/DataLoadWarning';

const ImportDataModal = retryableLazy(() => import('@/components/modals/import-data-modal'));
const AssignGoalToStudentModal = retryableLazy(() => import('@/components/modals/assign-goal-to-student-modal'));
const EditAssignedGoalModal = retryableLazy(() => import('@/components/modals/edit-assigned-goal-modal'));
const ConfirmationModal = retryableLazy(() => import('@/components/modals/confirmation-modal'));

const GOAL_FILTERS: { id: ProfileGoalFilter; label: string }[] = [
  { id: 'active', label: 'Active' },
  { id: 'mastered', label: 'Mastered' },
  { id: 'archived', label: 'Archived' },
];
const GOAL_FILTER_EMPTY: Record<ProfileGoalFilter, string> = {
  active: 'No goals still being worked on. Mastered and archived goals are under their own buttons.',
  mastered: 'No goals have met mastery yet.',
  archived: 'No archived goals.',
};


export default function StudentProfileView() {
  const searchParams = useSearchParams();
  // The student is handed over on the device (src/lib/student-nav.ts), not in the address. An old link with
  // ?id= still opens that student; the id is then taken out of the address.
  const studentIdFromLink = searchParams.get('id') ?? undefined;
  const router = useRouter();
  const [openStudentId, setOpenStudentId] = useState<string | undefined>(undefined);
  const [openStudentRead, setOpenStudentRead] = useState(false);
  useEffect(() => {
    if (studentIdFromLink) {
      openStudentProfile(studentIdFromLink);
      router.replace(STUDENT_PROFILE_PATH, { scroll: false });
    }
    const read = () => { setOpenStudentId(studentIdFromLink ?? openedStudentId()); setOpenStudentRead(true); };
    read();
    return onOpenStudent(read);
  }, [studentIdFromLink, router]);
  const { toast } = useToast();
  
  const {
    students,
    sessions,
    loading, 
    error,
    selectedStudent,
    setSelectedStudent,
    openEditStudentModal, 
    closeEditStudentModal,
    deletingStudent, 
    openDeleteConfirmationModal,
    closeDeleteConfirmationModal, 
    removeGoalFromStudent,
    duplicateStudentGoal,
    editingAssignedGoal, 
    openEditAssignedGoalModal, 
    closeEditAssignedGoalModal, 
    updateStudentGoal,
    updateStudent,
    importSessions,
    deletingAssignedGoal,
    openDeleteAssignedGoalConfirmationModal,
    closeDeleteAssignedGoalConfirmationModal,
    deleteStudent,
  } = useStudentData();

  const [currentStudent, setCurrentStudent] = useState<Student | null>(null);
  const [isCsvWarningOpen, setIsCsvWarningOpen] = useState(false);
  const [isAssignGoalModalOpen, setIsAssignGoalModalOpen] = useState(false);
  const [isImportModalOpen, setIsImportModalOpen] = useState(false);
  const [isDeleteConfirmationOpen, setIsDeleteConfirmationOpen] = useState(false);


  useEffect(() => {
    if (!openStudentRead) return;
    if (openStudentId) {
      const foundStudent = students.find(s => s.id === openStudentId);
      if (foundStudent) {
        setCurrentStudent(foundStudent);
        if (!selectedStudent || selectedStudent.id !== foundStudent.id) {
          setSelectedStudent(foundStudent);
        }
      } else if (!loading) { // If not loading and student not found
        setCurrentStudent(null);
      }
    } else if (!loading) { // If no studentId in URL and not loading
      setCurrentStudent(null);
    }
  }, [openStudentRead, openStudentId, students, loading, selectedStudent, setSelectedStudent]);

  // The profile's goal and archive dialogs are kept in app-wide state, so one left open when the profile is left
  // (Back, a sidebar link) would show again on the next profile while still acting on the first student. They
  // close when the profile closes or shows another student, and each shows only for the student on screen.
  const shownStudentId = currentStudent?.id;
  const deletingStudentRef = useRef(deletingStudent);
  deletingStudentRef.current = deletingStudent;
  useEffect(() => () => {
    closeEditAssignedGoalModal();
    closeDeleteAssignedGoalConfirmationModal();
    closeEditStudentModal();
    if (deletingStudentRef.current?.type === 'student') closeDeleteConfirmationModal();
  }, [shownStudentId, closeEditAssignedGoalModal, closeDeleteAssignedGoalConfirmationModal, closeDeleteConfirmationModal, closeEditStudentModal]);

  const studentSessions = React.useMemo(() => {
    if (!currentStudent) return [];
    return sessions.filter(s => s.studentId === currentStudent.id);
  }, [currentStudent, sessions]);

  // Each goal card's latest value, trend and mastery, as Reports works them out.
  const goalSummaries = React.useMemo(
    () => new Map((currentStudent?.goals ?? []).map(g => [g.id, profileGoalSummary(g, studentSessions)] as const)),
    [currentStudent, studentSessions],
  );
  const [goalFilter, setGoalFilter] = useState<ProfileGoalFilter>('active');
  // Another student starts on their active goals (and without the first student's dialog open).
  const [filterStudentId, setFilterStudentId] = useState(shownStudentId);
  if (filterStudentId !== shownStudentId) {
    setFilterStudentId(shownStudentId);
    setGoalFilter('active');
    setIsAssignGoalModalOpen(false);
  }
  const switchList = React.useMemo(() => profileSwitchList(students, currentStudent?.id), [students, currentStudent?.id]);


  if ((loading || !openStudentRead) && !currentStudent) { 
    return <StudentProfileSkeleton />;
  }

  if (!currentStudent && !loading) {
    return (
      <Card className="mt-4">
        <CardHeader>
          <CardTitle className="flex items-center gap-2"><Info className="text-destructive"/>Student Not Found</CardTitle>
        </CardHeader>
        <CardContent>
          <p>{openStudentId ? 'This student could not be found. They may have been deleted.' : 'No student is open. Choose one from your students.'}</p>
          <Button onClick={() => router.push('/student-profile')} className="mt-4">Go to Student Selection</Button>
        </CardContent>
      </Card>
    );
  }
  
  if (!currentStudent) {
    return <StudentProfileSkeleton />; 
  }

  const filterOf = (goal: Goal) => profileGoalFilter(goal, goalSummaries.get(goal.id) ?? { mastered: false });
  const filterCounts: Record<ProfileGoalFilter, number> = { active: 0, mastered: 0, archived: 0 };
  currentStudent.goals.forEach(g => { filterCounts[filterOf(g)]++; });
  const shownGoals = currentStudent.goals.filter(g => filterOf(g) === goalFilter);
  const showModes = !!currentStudent.commModes || currentStudent.goals.some(g => captureTypeOf(g) === 'COMMUNICATION_TRIALS');

  const handleExportData = () => {
    if (!currentStudent || studentSessions.length === 0) {
      toast({
        title: "No Data to Export",
        description: "There is no session data for this student.",
        variant: "default",
      });
      return;
    }
    // Confirmed in CsvExportWarning first (the file holds student data in plain text).
    setIsCsvWarningOpen(true);
  };

  const handleOpenEditAssignedGoalModal = (goal: Goal) => {
    if (currentStudent) {
      openEditAssignedGoalModal(currentStudent.id, goal);
    }
  };

  /** Adds a copy right after the goal and opens it for editing, to change it into a similar goal. */
  const handleDuplicateGoal = async (goal: Goal) => {
    if (!currentStudent) return;
    const copy = await duplicateStudentGoal(currentStudent.id, goal.id);
    if (copy) openEditAssignedGoalModal(currentStudent.id, copy);
  };

  const handleToggleArchiveGoal = async (goal: Goal) => {
    if (currentStudent) {
      await updateStudentGoal(currentStudent.id, goal.id, { isArchived: !goal.isArchived });
    }
  };

  const handleToggleArchiveStudent = () => {
    if (currentStudent) {
      openDeleteConfirmationModal(currentStudent, 'student');
    }
  };
  
  const handleDeleteStudent = () => {
      if (currentStudent) {
          setIsDeleteConfirmationOpen(true);
      }
  };


  return (
    <div className="space-y-6">
      {/* One list that can't be read (sessions, say) doesn't stop the profile: what loaded is shown. */}
      <DataLoadWarning error={error} />
      {isImportModalOpen && (
        <LazyBoundary label="Import Data dialog" onDismiss={() => setIsImportModalOpen(false)}>
          <Suspense fallback={null}>
            <ImportDataModal onClose={() => setIsImportModalOpen(false)} onImport={importSessions} />
          </Suspense>
        </LazyBoundary>
      )}

      {editingAssignedGoal && currentStudent && editingAssignedGoal.studentId === currentStudent.id && (
        <LazyBoundary label="Edit Goal dialog" onDismiss={closeEditAssignedGoalModal}>
          <Suspense fallback={null}>
            <EditAssignedGoalModal
              isOpen={!!editingAssignedGoal}
              onClose={closeEditAssignedGoalModal}
              studentId={editingAssignedGoal.studentId}
              goalToEdit={editingAssignedGoal.goal}
            />
          </Suspense>
        </LazyBoundary>
      )}

      {deletingAssignedGoal && currentStudent && deletingAssignedGoal.studentId === currentStudent.id && (
        <LazyBoundary label="Confirmation dialog" onDismiss={closeDeleteAssignedGoalConfirmationModal}>
          <Suspense fallback={null}>
            <ConfirmationModal
              isOpen={!!deletingAssignedGoal}
              onClose={closeDeleteAssignedGoalConfirmationModal}
              // Returns whether it was saved, so the window stays open (and says so) when it wasn't.
              onConfirm={() => removeGoalFromStudent(deletingAssignedGoal.studentId, deletingAssignedGoal.goal.id)}
              title={`Remove Goal: "${deletingAssignedGoal.goal.name}"?`}
              description={`Are you sure you want to remove this goal from ${currentStudent.name}? This action cannot be undone.`}
              confirmText="Yes, Remove Goal"
            />
          </Suspense>
        </LazyBoundary>
      )}

      {/* Modal for Archiving */}
      {deletingStudent && deletingStudent.type === 'student' && (deletingStudent.item as Student | null)?.id === currentStudent?.id && (
        <LazyBoundary label="Confirmation dialog" onDismiss={closeDeleteConfirmationModal}>
          <Suspense fallback={null}>
            <ConfirmationModal
              isOpen={!!deletingStudent}
              onClose={closeDeleteConfirmationModal}
              title={
                (deletingStudent.item as Student).isArchived ? `Unarchive Student: ${(deletingStudent.item as Student).name}` : `Archive Student: ${(deletingStudent.item as Student).name}`
              }
              description={
                (deletingStudent.item as Student).isArchived ? "Unarchiving this student will make them visible in all active lists again. Are you sure?" : "Archiving a student will hide them from active lists. Their data will be preserved. Are you sure?"
              }
              onConfirm={() => updateStudent((deletingStudent.item as Student).id, { isArchived: !(deletingStudent.item as Student).isArchived })}
              confirmText={
                (deletingStudent.item as Student).isArchived ? 'Yes, Unarchive' : 'Yes, Archive'
              }
            />
          </Suspense>
        </LazyBoundary>
      )}

      {/* Modal for Deleting */}
      {isDeleteConfirmationOpen && currentStudent && (
        <LazyBoundary label="Confirmation dialog" onDismiss={() => setIsDeleteConfirmationOpen(false)}>
          <Suspense fallback={null}>
            <ConfirmationModal
              isOpen={isDeleteConfirmationOpen}
              onClose={() => setIsDeleteConfirmationOpen(false)}
              title={`Delete Student: ${currentStudent.name}?`}
              description="Are you sure you want to permanently delete this student and all their associated session data? This action cannot be undone."
              // Back to the student list only once the student is deleted; otherwise the window stays open and says so.
              onConfirm={async () => {
                if (!(await deleteStudent(currentStudent.id))) return false;
                setIsDeleteConfirmationOpen(false);
                router.push('/student-profile');
              }}
              confirmText="Yes, Delete Permanently"
            />
          </Suspense>
        </LazyBoundary>
      )}


      {/* Header band: back to Students, the switcher to the previous or next student, then who this is and the main actions. */}
      <div className="flex flex-wrap items-center gap-2">
        <Button asChild variant="ghost" size="sm" className="-ml-2">
          <Link href="/student-profile"><ArrowLeft className="mr-1 h-4 w-4" aria-hidden />All Students</Link>
        </Button>
        <StudentSwitcher students={switchList} currentId={currentStudent.id} />
      </div>

      <section aria-labelledby="student-name" className="relative overflow-hidden rounded-xl border border-l-4 border-l-primary bg-gradient-to-r from-primary/10 via-card to-card px-4 py-5 shadow-sm sm:px-6">
        <div className="grid items-center gap-4 lg:grid-cols-[auto_minmax(0,1fr)_auto] grid-cols-[auto_minmax(0,1fr)]">
          <Avatar className="h-14 w-14 sm:h-16 sm:w-16">
            <AvatarFallback className="bg-primary/15 text-xl font-semibold text-primary">{currentStudent.name.substring(0, 2).toUpperCase()}</AvatarFallback>
          </Avatar>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h1 id="student-name" className="text-3xl font-extrabold leading-tight tracking-tight text-foreground sm:text-4xl">{currentStudent.name}</h1>
              {currentStudent.isArchived && <Badge variant="outline" className="border-orange-500 text-orange-700 dark:text-orange-500">Archived</Badge>}
            </div>
            <p className="mt-1 flex flex-wrap gap-x-4 gap-y-0.5 text-sm text-muted-foreground">
              <span>Added {formatDate(currentStudent.createdAt)}</span>
              {currentStudent.iep?.iepDate && <span>IEP {formatDateOnly(currentStudent.iep.iepDate)}</span>}
              <span>{filterCounts.active} active goal{filterCounts.active === 1 ? '' : 's'}{filterCounts.mastered > 0 && ` · ${filterCounts.mastered} mastered`}</span>
            </p>
          </div>
          <div className="col-span-2 flex flex-wrap gap-2 lg:col-span-1">
            {!currentStudent.isArchived && (
              <Button asChild className="flex-[1_1_100%] sm:flex-none">
                <Link {...dataEntryLink(currentStudent.id)}><CheckSquare className="mr-2 h-4 w-4" aria-hidden />Enter Data</Link>
              </Button>
            )}
            {!currentStudent.isArchived && (
              <Button asChild variant="outline" className="flex-1 sm:flex-none">
                <Link {...studentReportLink(currentStudent.id)}><BarChart2 className="mr-2 h-4 w-4" aria-hidden />View Report</Link>
              </Button>
            )}
            {currentStudent && (
              <CsvExportWarning
                studentName={currentStudent.name}
                open={isCsvWarningOpen}
                onCancel={() => setIsCsvWarningOpen(false)}
                onConfirm={(deidentified) => {
                  setIsCsvWarningOpen(false);
                  void import('@/lib/session-csv')
                    .then(({ downloadSessionsCsv }) => downloadSessionsCsv(studentSessions, currentStudent.name, { deidentified }))
                    .catch(() => {
                      toast({ title: 'Export Failed', description: 'Could not save the CSV file on this device.', variant: 'destructive' });
                    });
                }}
              />
            )}
            <Button variant="outline" onClick={() => openEditStudentModal(currentStudent)}
              className="flex-1 sm:flex-none">
              <Edit3 className="mr-2 h-4 w-4" aria-hidden />Edit Student Info
            </Button>
            {/* Used less often, so kept in a menu: moving data in and out, archiving and deleting. Not modal, and the
                items act on select, so a dialog opened from it gets the focus and leaves the page usable when closed. */}
            <DropdownMenu modal={false}>
              <DropdownMenuTrigger asChild>
                <Button variant="outline" aria-label={`More actions for ${currentStudent.name}`}>
                  <MoreHorizontal className="h-4 w-4" aria-hidden />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-56">
                <DropdownMenuItem onSelect={handleExportData} disabled={studentSessions.length === 0}>
                  <Download className="mr-2 h-4 w-4" aria-hidden /> Export Data (CSV)
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => setIsImportModalOpen(true)}>
                  <Upload className="mr-2 h-4 w-4" aria-hidden /> Import Data
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem onSelect={handleToggleArchiveStudent}>
                  {currentStudent.isArchived ? <ArchiveRestore className="mr-2 h-4 w-4" aria-hidden /> : <Archive className="mr-2 h-4 w-4" aria-hidden />}
                  {currentStudent.isArchived ? 'Unarchive Student' : 'Archive Student'}
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={handleDeleteStudent} className="text-destructive focus:text-destructive">
                  <Trash2 className="mr-2 h-4 w-4" aria-hidden /> Delete Student
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </div>
      </section>

      {/* The tiles overlap the bottom of the band. */}
      <div>
        <ProfileGlance student={currentStudent} sessions={studentSessions} />
      </div>

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <section aria-labelledby="goals-heading" className="min-w-0">
          <div className="mb-3 flex flex-wrap items-center gap-2">
            <h2 id="goals-heading" className="flex items-center gap-2 text-xl font-bold text-foreground"><Target className="h-5 w-5 text-primary" aria-hidden />Goals</h2>
            <div role="group" aria-label="Show goals" className="flex overflow-hidden rounded-md border bg-card">
              {GOAL_FILTERS.map(f => (
                <button key={f.id} type="button" aria-pressed={goalFilter === f.id} onClick={() => setGoalFilter(f.id)}
                  className={cn('h-9 px-3 text-sm font-semibold text-muted-foreground transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring', goalFilter === f.id && 'bg-accent text-primary')}>
                  {f.label} <span className="tabular-nums">({filterCounts[f.id]})</span>
                </button>
              ))}
            </div>
            <Button size="sm" onClick={() => setIsAssignGoalModalOpen(true)} className="ml-auto">
              <PlusCircle className="mr-2 h-4 w-4" aria-hidden /> Assign / Create Goal
            </Button>
          </div>
          {currentStudent.goals.length === 0 ? (
            <p className="rounded-xl border border-dashed bg-card p-6 text-center text-muted-foreground">No goals assigned to this student yet. Click &ldquo;Assign / Create Goal&rdquo; to add one.</p>
          ) : shownGoals.length === 0 ? (
            <p className="rounded-xl border border-dashed bg-card p-6 text-center text-muted-foreground">{GOAL_FILTER_EMPTY[goalFilter]}</p>
          ) : (
            <ul className="space-y-3">
              {shownGoals.map(goal => (
                <ProfileGoalCard
                  key={goal.id}
                  goal={goal}
                  student={currentStudent}
                  summary={goalSummaries.get(goal.id)!}
                  onEdit={() => handleOpenEditAssignedGoalModal(goal)}
                  onDuplicate={() => handleDuplicateGoal(goal)}
                  onToggleArchive={() => handleToggleArchiveGoal(goal)}
                  onRemove={() => openDeleteAssignedGoalConfirmationModal(currentStudent.id, goal)}
                />
              ))}
            </ul>
          )}
        </section>
        <aside className="grid content-start gap-4">
          <RecentSessions sessions={studentSessions} />
          {showModes && <CommunicationModes student={currentStudent} onEdit={() => openEditStudentModal(currentStudent)} />}
        </aside>
      </div>

      <LazyBoundary label="The assign-goal dialog" onDismiss={() => setIsAssignGoalModalOpen(false)}>
        <Suspense fallback={null}>
          {isAssignGoalModalOpen && currentStudent && (
            <AssignGoalToStudentModal
              student={currentStudent}
              isOpen={isAssignGoalModalOpen}
              onClose={() => setIsAssignGoalModalOpen(false)}
            />
          )}
        </Suspense>
      </LazyBoundary>
    </div>
  );
}


function StudentProfileSkeleton() {
  return (
    <div className="space-y-6">
      <Card>
        <CardHeader className="flex flex-col xl:flex-row justify-between items-start xl:items-center gap-4 p-4 sm:p-6">
          <div className="flex items-center gap-4">
            <Skeleton className="h-16 w-16 rounded-full" />
            <div>
              <Skeleton className="h-8 w-48 mb-2" />
              <Skeleton className="h-4 w-64" />
            </div>
          </div>
          <div className="flex flex-col sm:flex-row gap-2 mt-2 sm:mt-0 w-full sm:w-auto">
            <Skeleton className="h-9 w-full sm:w-32" />
            <Skeleton className="h-9 w-full sm:w-28" />
            <Skeleton className="h-9 w-full sm:w-32" />
          </div>
        </CardHeader>
      </Card>

      <Card>
        <CardHeader className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-2">
          <Skeleton className="h-7 w-40" />
          <Skeleton className="h-9 w-full sm:w-36" />
        </CardHeader>
        <CardContent className="space-y-4">
           <div className="text-center py-6 text-muted-foreground">
                <Info className="mx-auto h-10 w-10 mb-2 text-primary" />
                Loading student goals...
            </div>
        </CardContent>
      </Card>
    </div>
  );
}

