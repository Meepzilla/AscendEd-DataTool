
'use client';
import React, { Suspense, useState, useMemo, useEffect } from 'react';
import { useStudentData } from '@/hooks/use-student-data';
import { Card, CardHeader, CardTitle, CardDescription, CardContent } from '@/components/ui/card';
import { UserSearch, UsersRound } from 'lucide-react';
import { Button } from '@/components/ui/button';
import AppLoadingSkeleton from '@/components/layout/AppLoadingSkeleton';
import StudentFilters, { type StudentSortOrder } from '@/components/student-selection/StudentFilters';
import StudentSelectionGrid from '@/components/student-selection/StudentSelectionGrid';
import StudentSelectionList from '@/components/student-selection/StudentSelectionList';
import { getStudentsView, setStudentsView, type StudentsView } from '@/lib/ui-preferences';
import { LazyBoundary, retryableLazy } from '@/components/ui/lazy-boundary';

const ManageGroupsDialog = retryableLazy(() => import('@/components/student-groups/ManageGroupsDialog'));

export default function StudentProfileLandingPage() {
  const { students, loading, openAddStudentModal } = useStudentData();
  const [showArchived, setShowArchived] = useState(false);
  const [isGroupsOpen, setIsGroupsOpen] = useState(false);
  const [searchTerm, setSearchTerm] = useState('');
  const [sortOrder, setSortOrder] = useState<StudentSortOrder>('updated-desc');
  // The saved layout is read after the first render, so the statically built page and the first paint agree.
  const [view, setViewState] = useState<StudentsView>('cards');
  useEffect(() => { setViewState(getStudentsView()); }, []);
  const setView = (next: StudentsView) => { setViewState(next); setStudentsView(next); };

  const filteredStudents = useMemo(() => {
    let studentsToFilter = [...students];

    // Filter by archived status
    if (!showArchived) {
      studentsToFilter = studentsToFilter.filter(student => !student.isArchived);
    }
    
    // Filter by search term
    if (searchTerm.trim()) {
        studentsToFilter = studentsToFilter.filter(student => 
            student.name.toLowerCase().includes(searchTerm.toLowerCase())
        );
    }

    // Sort the students
    studentsToFilter.sort((a, b) => {
        const getDate = (dateString: string | undefined) => (dateString ? new Date(dateString).getTime() : 0);
        
        switch (sortOrder) {
            case 'name-asc':
                return a.name.localeCompare(b.name);
            case 'name-desc':
                return b.name.localeCompare(a.name);
            case 'date-asc':
                return getDate(a.createdAt) - getDate(b.createdAt);
            case 'updated-asc':
                return getDate(a.updatedAt) - getDate(b.updatedAt);
            case 'updated-desc':
                return getDate(b.updatedAt) - getDate(a.updatedAt);
            case 'date-desc':
            default:
                return getDate(b.createdAt) - getDate(a.createdAt);
        }
    });

    return studentsToFilter;

  }, [students, showArchived, searchTerm, sortOrder]);

  if (loading) {
    return <AppLoadingSkeleton />;
  }

  return (
    <div className="space-y-6">
       <Card className="shadow-lg">
        <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-3 space-y-0">
          <div className="flex items-center gap-3">
              <UserSearch className="h-10 w-10 text-primary" />
              <div>
              <CardTitle role="heading" aria-level={1} className="text-3xl font-bold">Students</CardTitle>
              <CardDescription>
                  Search, sort, and select a student to view their profile or manage goals.
              </CardDescription>
              </div>
          </div>
          <Button variant="outline" size="sm" onClick={() => setIsGroupsOpen(true)}>
            <UsersRound className="mr-2 h-4 w-4" />Groups
          </Button>
          {isGroupsOpen && (
            <LazyBoundary label="Manage Groups dialog" floating onDismiss={() => setIsGroupsOpen(false)}>
              <Suspense fallback={null}>
                <ManageGroupsDialog open={isGroupsOpen} onOpenChange={setIsGroupsOpen} />
              </Suspense>
            </LazyBoundary>
          )}
        </CardHeader>
        <CardContent>
            <StudentFilters 
                searchTerm={searchTerm}
                setSearchTerm={setSearchTerm}
                sortOrder={sortOrder}
                setSortOrder={setSortOrder}
                showArchived={showArchived}
                setShowArchived={setShowArchived}
                onAddStudent={openAddStudentModal}
                view={view}
                setView={setView}
            />
        </CardContent>
      </Card>
      
      {filteredStudents.length === 0 && !loading ? (
         <Card>
            <CardHeader className="text-center">
                <CardTitle>No Students Found</CardTitle>
                <CardDescription>
                    {students.length > 0 ? "No students match your current filters." : <>Add a student with the Add Student button above<span className="touch:hidden"> (or press Alt+M)</span>, or import several from Settings → Import Students.</>}
                </CardDescription>
            </CardHeader>
        </Card>
      ) : (
        view === 'list' ? <StudentSelectionList students={filteredStudents} /> : <StudentSelectionGrid students={filteredStudents} />
      )}
    </div>
  );
}
