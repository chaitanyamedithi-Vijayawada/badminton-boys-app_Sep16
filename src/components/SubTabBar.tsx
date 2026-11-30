import { useApp } from '../context/AppContext';
import { groupOfTab, visibleTabsOf, SUB_TAB_LABELS } from '../lib/navGroups';

// Segmented bar for groups that hold more than one screen (Play, Admin when Stretch is back).
export default function SubTabBar() {
  const { activeTab, setActiveTab, hiddenTabs } = useApp();
  const tabs = visibleTabsOf(groupOfTab(activeTab), hiddenTabs);
  if (tabs.length < 2) return null;
  return (
    <div className="px-4 pt-3" role="tablist">
      <div className="fl-seg">
        {tabs.map(t => (
          <button
            key={t}
            role="tab"
            aria-selected={t === activeTab}
            aria-pressed={t === activeTab}
            onClick={() => setActiveTab(t)}
          >
            {SUB_TAB_LABELS[t]}
          </button>
        ))}
      </div>
    </div>
  );
}
