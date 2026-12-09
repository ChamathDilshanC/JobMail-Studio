// Work Experience Model
export interface WorkExperience {
  id: string;
  company: string;
  /** Optional company website, linked from the company name in emails. */
  companyUrl?: string;
  position: string;
  location: string;
  startDate: string;
  endDate: string;
  currentlyWorking: boolean;
  description: string;
  responsibilities: string[];
}

// Helper function to create an empty work experience
export const createEmptyWorkExperience = (): WorkExperience => ({
  id: '',
  company: '',
  companyUrl: '',
  position: '',
  location: '',
  startDate: '',
  endDate: '',
  currentlyWorking: false,
  description: '',
  responsibilities: [''],
});

