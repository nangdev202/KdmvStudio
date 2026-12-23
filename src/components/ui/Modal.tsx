import { X } from 'lucide-react'; import type { ReactNode } from 'react'; import { Button } from './Button';
export function Modal({title,children,onClose}:{title:string;children:ReactNode;onClose:()=>void}){return <div className="ui-modal-backdrop"><div className="ui-modal"><header><h2>{title}</h2><Button variant="icon" onClick={onClose}><X size={16}/></Button></header>{children}</div></div>}
