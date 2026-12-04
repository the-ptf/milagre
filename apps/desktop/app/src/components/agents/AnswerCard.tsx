import { BubbleChatQuestionIcon } from "@hugeicons/core-free-icons";
import type { AnsweredQuestion } from "../../model";
import { Icon } from "../primitives/Icon";
import { PromptText } from "../PromptText";

export function AnswerCard({
  answered,
  skills,
  files,
}: {
  answered: AnsweredQuestion[];
  skills: ReadonlyMap<string, string>;
  files: (path: string) => boolean;
}) {
  return (
    <div data-slot="answer-card" className="w-full max-w-md overflow-hidden rounded-card border border-line bg-surface text-13">
      <div className="flex items-center gap-2 border-b border-line px-3 py-2 text-12 text-ink-2">
        <Icon icon={BubbleChatQuestionIcon} size={14} />
        {answered.length === 1 ? "Answered the question" : `Answered ${answered.length} questions`}
      </div>
      {answered.map((item, index) => (
        <div key={index} data-slot="answer-card-row" className="border-t border-line px-3 py-2 first:border-t-0">
          <span className="block text-12 text-ink-3">{item.question}</span>
          <span className="block font-medium break-words text-ink [overflow-wrap:anywhere]">
            <PromptText text={item.answers.join(", ")} skills={skills} files={files} />
          </span>
        </div>
      ))}
    </div>
  );
}
