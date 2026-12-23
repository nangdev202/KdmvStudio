import { ChromaKeySection } from './inspector/ChromaKeySection';
import { MaskingSection } from './inspector/MaskingSection';

export function VideoEffectsPanel({clipId}:{clipId:string}){return <><ChromaKeySection clipId={clipId}/><MaskingSection clipId={clipId}/></>}
