
'use client';

import React, { useState, useEffect, useRef } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import Link from 'next/link';
import GenericModal from './generic-modal';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Form, FormControl, FormField, FormItem, FormLabel, FormMessage } from '@/components/ui/form';
import { useStudentData } from '@/hooks/use-student-data';
import { StudentSchema } from '@/lib/schemas';
import { usePathname, useRouter } from 'next/navigation';
import { useToast } from '@/hooks/use-toast';
import { ToastAction } from '@/components/ui/toast';
import { openStudentProfile, STUDENT_PROFILE_PATH } from '@/lib/student-nav';

type AddStudentFormData = z.infer<typeof StudentSchema>;

export default function AddStudentModal() {
  const { isAddStudentModalOpen, closeAddStudentModal, addStudent, loading: dataLoading } = useStudentData();
  const router = useRouter();
  const pathname = usePathname();
  const { toast } = useToast();
  const [isSubmitting, setIsSubmitting] = useState(false);
  const form = useForm<AddStudentFormData>({
    resolver: zodResolver(StudentSchema),
    defaultValues: {
      name: '',
    },
  });
  const nameInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (isAddStudentModalOpen) {
      form.reset(); // Reset form on open
      // Auto-focus on name field when opened
      setTimeout(() => nameInputRef.current?.focus(), 100);
    }
  }, [isAddStudentModalOpen, form]);

  const onSubmit = async (data: AddStudentFormData) => {
    setIsSubmitting(true);
    let newStudent;
    try {
      newStudent = await addStudent(data.name, { quiet: true });
    } finally {
      setIsSubmitting(false);
    }
    if (newStudent) {
      closeAddStudentModal();
      // Next: their goals. From the dashboard or Students, go to the new profile; elsewhere (Data Entry in the
      // middle of a session) leave the page as it is and offer the way there.
      const goToProfile = () => { openStudentProfile(newStudent.id); router.push(STUDENT_PROFILE_PATH); };
      if (pathname?.startsWith('/dashboard') || pathname === '/student-profile' || pathname === '/student-profile/') {
        toast({ title: `${newStudent.name} added`, description: 'Next, give them goals with Assign / Create Goal.' });
        goToProfile();
      } else {
        toast({
          title: `${newStudent.name} added`,
          description: 'Give them goals on their profile.',
          action: <ToastAction altText={`Add goals for ${newStudent.name}`} onClick={goToProfile}>Add goals</ToastAction>,
        });
      }
    }
    // Error handling is done within addStudent via toast
  };

  return (
    <GenericModal
      isOpen={isAddStudentModalOpen}
      onClose={closeAddStudentModal}
      title="Add New Student"
      description="Enter the student's name to add them to your records."
    >
      <Form {...form}>
        <form 
          onSubmit={form.handleSubmit(onSubmit)} 
          onKeyDown={(e) => {
            if (e.ctrlKey && e.key === 'Enter') {
              e.preventDefault();
              e.stopPropagation();
              form.handleSubmit(onSubmit)();
            }
          }}
          className="space-y-6"
        >
          <FormField
            control={form.control}
            name="name"
            render={({ field }) => (
              <FormItem>
                <FormLabel htmlFor="studentName">Student Name</FormLabel>
                <FormControl>
                  <Input 
                    id="studentName" 
                    placeholder="e.g., John Doe" 
                    {...field} 
                    ref={nameInputRef} 
                    aria-required="true"
                  />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />
          <p className="text-sm text-muted-foreground">
            Adding several students with IEP dates and goals?{' '}
            <Link href="/settings#import-students" className="underline hover:text-primary" onClick={closeAddStudentModal}>
              Import them from a spreadsheet
            </Link>.
          </p>
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="outline" onClick={closeAddStudentModal} disabled={isSubmitting || dataLoading}>
              Cancel
            </Button>
            <Button type="submit" disabled={isSubmitting || dataLoading}>
              {isSubmitting || dataLoading ? 'Adding...' : 'Add Student'}
            </Button>
          </div>
        </form>
      </Form>
    </GenericModal>
  );
}
