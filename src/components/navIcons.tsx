import type { ComponentType, SVGProps } from 'react';
import {
  Archive,
  Bank,
  BookStack,
  Brain,
  Calendar,
  CalendarCheck,
  ChatBubble,
  ClipboardCheck,
  CloudUpload,
  Community,
  CreditCard,
  Database,
  EuroSquare,
  Group,
  Hammer,
  KanbanBoard,
  Lock,
  Mail,
  MediaImage,
  MultiBubble,
  MultiplePages,
  NavArrowDown,
  NavArrowLeft,
  NavArrowRight,
  Page,
  PageEdit,
  Phone,
  Post,
  PrivacyPolicy,
  ReceiveEuros,
  Settings,
  ShieldCheck,
  StatsUpSquare,
  Suitcase,
  Table,
  TaskList,
  UserSquare,
  ViewGrid,
  WarningTriangle,
} from 'iconoir-react';

// Icônes de la barre de navigation (barre latérale, tiroir mobile, pastille de raccourcis), prises dans Iconoir.
// Le reste de l'application garde Tabler Icons. Les noms décrivent l'usage, pas le dessin : changer de
// bibliothèque ou de pictogramme se fait ici, sans toucher aux écrans.

export type NavIcon = ComponentType<{ size?: number; className?: string }>;

/** Iconoir se dimensionne par `width` et `height` : l'enveloppe garde la prop `size` des icônes Tabler. */
function navIcon(Icon: ComponentType<SVGProps<SVGSVGElement>>): NavIcon {
  return function NavIconoir({ size = 24, className }) {
    return <Icon width={size} height={size} className={className} aria-hidden="true" />;
  };
}

export const NavDashboard = navIcon(ViewGrid);
export const NavTeam = navIcon(Group);
export const NavProjects = navIcon(Suitcase);
export const NavSharedProjects = navIcon(Community);
export const NavTenders = navIcon(ClipboardCheck);
export const NavProposals = navIcon(PageEdit);
export const NavContracts = navIcon(PrivacyPolicy);
export const NavInvoices = navIcon(ReceiveEuros);
export const NavGantt = navIcon(StatsUpSquare);
export const NavFeeForecast = navIcon(EuroSquare);
export const NavWorkload = navIcon(CalendarCheck);
export const NavKanban = navIcon(KanbanBoard);
export const NavCalendar = navIcon(Calendar);
export const NavMeetings = navIcon(MultiBubble);
export const NavWorkOrders = navIcon(TaskList);
export const NavPhoneCalls = navIcon(Phone);
export const NavPostalMail = navIcon(Post);
export const NavMailbox = navIcon(Mail);
export const NavDocuments = navIcon(MultiplePages);
export const NavSpecifications = navIcon(BookStack);
export const NavDatabase = navIcon(Database);
export const NavTemplates = navIcon(Table);
export const NavDocumentTemplates = navIcon(Page);
export const NavReferences = navIcon(Archive);
export const NavInspiration = navIcon(MediaImage);
export const NavContacts = navIcon(UserSquare);
export const NavSettings = navIcon(Settings);
export const NavBilling = navIcon(CreditCard);
export const NavSupport = navIcon(ChatBubble);
export const NavMessages = navIcon(ChatBubble);
export const NavInvoicePortal = navIcon(CloudUpload);
export const NavChorusPro = navIcon(Bank);
export const NavInsurance = navIcon(ShieldCheck);
export const NavSuperAdmin = navIcon(Lock);
export const NavSiteReports = navIcon(Hammer);
export const NavAgents = navIcon(Brain);
export const NavWarning = navIcon(WarningTriangle);
export const NavChevronDown = navIcon(NavArrowDown);
export const NavChevronRight = navIcon(NavArrowRight);
export const NavChevronLeft = navIcon(NavArrowLeft);
