
'use client';

import React, { useEffect, useRef, useState, Suspense } from 'react';
import { LazyBoundary, retryableLazy } from '@/components/ui/lazy-boundary';
import { fillNameBlanks } from '@/lib/goal-blanks';
import { useRouter, useSearchParams } from 'next/navigation';
import { useStudentData } from '@/hooks/use-student-data';
import type { Student, Goal } from '@/lib/types';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Avatar, AvatarFallback } from '@/components/ui/avatar';
import { Edit, Copy, Trash2, PlusCircle, Info, Target, Edit3, CheckSquare, TrendingUp, Archive, ArchiveRestore, Upload, Download, ArrowLeft, BarChart2, MoreHorizontal } from 'lucide-react';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { formatDate, formatGoalTarget, goalStatement, goalTypeLabel } from '@/lib/helpers';
import { Skeleton } from '@/components/ui/skeleton';
import { Badge } from '@/components/ui/badge';
import Link from 'next/link';
import CsvExportWarning from '@/components/CsvExportWarning';
import { useToast } from '@/hooks/use-toast';
import { dataEntryLink, onOpenStudent, openedStudentId, openStudentProfile, STUDENT_PROFILE_PATH, studentReportLink } from '@/lib/student-nav';

import StudentOverviewCard from '@/components/student-profile/StudentOverviewCard';
import { DataLoadWarning } from '@/components/DataLoadWarning';

const ImportDataModal = retryableLazy(() => import('@/components/modals/import-data-modal'));
const AssignGoalToStudentModal = retryableLazy(() => import('@/components/modals/assign-goal-to-student-modal'));
const EditAssignedGoalModal = retryableLazy(() => import('@/components/modals/edit-assigned-goal-modal'));
const ConfirmationModal = retryableLazy(() => import('@/components/modals/confirmation-modal'));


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
    if (deletingStudentRef.current?.type === 'student') closeDeleteConfirmationModal();
  }, [shownStudentId, closeEditAssignedGoalModal, closeDeleteAssignedGoalConfirmationModal, closeDeleteConfirmationModal]);

  const studentSessions = React.useMemo(() => {
    if (!currentStudent) return [];
    return sessions.filter(s => s.studentId === currentStudent.id);
  }, [currentStudent, sessions]);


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


      <Card className="shadow-lg">
        <CardHeader className="flex flex-col xl:flex-row justify-between items-start xl:items-center gap-4 p-4 sm:p-6">
          <div className="flex items-center gap-3 sm:gap-4">
             <Link href="/student-profile" passHref>
                <Button variant="ghost" size="icon" className="h-10 w-10 shrink-0">
                  <ArrowLeft className="h-6 w-6" />
                  <span className="sr-only">Back to All Students</span>
                </Button>
              </Link>
            <Avatar className="h-14 w-14 sm:h-16 sm:w-16">
              <AvatarFallback className="bg-primary/15 text-primary text-xl font-semibold">{currentStudent.name.substring(0, 2).toUpperCase()}</AvatarFallback>
            </Avatar>
            <div>
              <div className="flex items-center gap-2">
                <CardTitle role="heading" aria-level={1} className="text-2xl sm:text-3xl font-bold">{currentStudent.name}</CardTitle>
                {currentStudent.isArchived && <Badge variant="outline" className="border-orange-500 text-orange-700 dark:text-orange-600 bg-orange-50 dark:bg-orange-900/20">Archived</Badge>}
              </div>
              <CardDescription className="text-xs sm:text-sm">
                Added {formatDate(currentStudent.createdAt)}
              </CardDescription>
            </div>
          </div>
          <div className="flex flex-wrap xl:flex-nowrap gap-2 w-full xl:w-auto">
            {/* This student's charts, data summary and attendance, with the Progress Report from there. */}
            {!currentStudent.isArchived && (
              <Button asChild size="sm" className="w-full sm:w-auto">
                <Link {...studentReportLink(currentStudent.id)}>
                  <BarChart2 className="mr-2 h-4 w-4" /> View Report
                </Link>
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
            <Button variant="outline" size="sm" onClick={() => openEditStudentModal(currentStudent)} className="w-full sm:w-auto">
              <Edit3 className="mr-2 h-4 w-4" /> Edit Student Info
            </Button>
            {/* Used less often, so kept in a menu: moving data in and out, archiving and deleting. Not modal, and the
                items act on select, so a dialog opened from it gets the focus and leaves the page usable when closed. */}
            <DropdownMenu modal={false}>
              <DropdownMenuTrigger asChild>
                <Button variant="outline" size="sm" className="w-full sm:w-auto" aria-label={`More actions for ${currentStudent.name}`}>
                  <MoreHorizontal className="mr-2 h-4 w-4" aria-hidden /> More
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
        </CardHeader>
      </Card>

      <StudentOverviewCard student={currentStudent} sessions={studentSessions} />

      <Card>
        <CardHeader className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-2">
          <CardTitle className="flex items-center gap-2"><Target className="text-primary" /> Assigned Goals ({currentStudent.goals.filter(g => !g.isArchived).length} Active / {currentStudent.goals.length} Total)</CardTitle>
          <Button size="sm" onClick={() => setIsAssignGoalModalOpen(true)} className="w-full sm:w-auto mt-2 sm:mt-0">
            <PlusCircle className="mr-2 h-4 w-4" /> Assign / Create Goal
          </Button>
        </CardHeader>
        <CardContent>
          {currentStudent.goals.length === 0 ? (
            <p className="text-muted-foreground">No goals assigned to this student yet. Click &ldquo;Assign / Create Goal&rdquo; to add one.</p>
          ) : (
            <ul className="space-y-4">
              {currentStudent.goals.map((goal) => (
                <li key={goal.id} className={`p-4 border rounded-lg shadow-sm bg-card hover:shadow-md transition-shadow ${goal.isArchived ? 'opacity-60 bg-muted/50' : ''}`}>
                  <div>
                      <h3 className="text-lg font-semibold text-primary">{fillNameBlanks(goal)}</h3>
                      <div className="flex flex-wrap items-center gap-1.5 mt-1">
                        <Badge variant="secondary" className="inline-flex items-center gap-1">
                          {goal.type === 'CUSTOM' && goal.customType?.color && (
                            <span className="h-2 w-2 rounded-full shrink-0" style={{ backgroundColor: goal.customType.color }} aria-hidden />
                          )}
                          {goalTypeLabel(goal)}
                        </Badge>
                        {goal.sessionTargetValue !== undefined && (
                          <Badge variant="outline">
                            <TrendingUp className="mr-1.5 h-3.5 w-3.5 text-green-700 dark:text-green-600" />
                            Target: {formatGoalTarget(goal, goal.sessionTargetValue, goal.targetDirection, goal.sessionTargetUses)}
                          </Badge>
                        )}
                        {goal.isArchived && <Badge variant="outline" className="border-orange-500 text-orange-700 dark:text-orange-600">Archived</Badge>}
                      </div>
                      <p className="text-sm text-muted-foreground mt-2 leading-relaxed">{goalStatement(goal, currentStudent.name, currentStudent.iep)}</p>
                  </div>
                  {/* Labelled actions, in one row (they wrap on a phone). */}
                  <div className="mt-3 pt-3 border-t flex flex-wrap items-center gap-2">
                    <Button variant="outline" size="sm" onClick={() => handleOpenEditAssignedGoalModal(goal)} aria-label={`Edit goal ${goal.name}`}>
                      <Edit className="mr-2 h-4 w-4" /> Edit Goal
                    </Button>
                    <Button variant="outline" size="sm" onClick={() => handleDuplicateGoal(goal)} aria-label={`Duplicate goal ${goal.name}`}>
                      <Copy className="mr-2 h-4 w-4" /> Duplicate
                    </Button>
                    <Button variant="outline" size="sm" onClick={() => handleToggleArchiveGoal(goal)}>
                      {goal.isArchived
                        ? <><ArchiveRestore className="mr-2 h-4 w-4 text-green-700 dark:text-green-600" /> Unarchive</>
                        : <><Archive className="mr-2 h-4 w-4 text-orange-700 dark:text-orange-600" /> Archive</>}
                    </Button>
                    <Button variant="outline" size="sm" onClick={() => openDeleteAssignedGoalConfirmationModal(currentStudent.id, goal)}>
                      <Trash2 className="mr-2 h-4 w-4 text-destructive" /> Remove
                    </Button>
                    {!goal.isArchived && (
                      <Link {...dataEntryLink(currentStudent.id, goal.id)}
                            className="inline-flex items-center text-sm text-primary hover:underline sm:ml-auto">
                        <CheckSquare className="mr-2 h-4 w-4" /> Enter/View Progress Data
                      </Link>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>

      <LazyBoundary label="The assign-goal dialog">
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

