import { createContext, useContext } from "react";

/**
 * True inside a proctored checkpoint (ADR-0030). Code in a question is then shown only: no Try
 * it, Copy or step-through trace, which would run the program and give the answer away.
 */
export const ProctoredContext = createContext(false);

export function useProctored(): boolean {
  return useContext(ProctoredContext);
}

/**
 * True inside a practice activity: code there is the question, so it shows Copy but no Try it or
 * trace, which would print the answer (critique F3). Lessons and a level's reading keep both.
 */
export const InActivityContext = createContext(false);

export function useInActivity(): boolean {
  return useContext(InActivityContext);
}
