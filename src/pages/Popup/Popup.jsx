import React, { useEffect, useRef, useState } from 'react';
import styled, { createGlobalStyle } from 'styled-components';

import './Fix';
import './Popup.css';
import RuleForm from './RuleForm';
import { ThemeProvider, createMuiTheme } from '@material-ui/core/styles';
import UpgradeNotice from './UpgradeNotice';
import { syncStorage } from '../Background/storageManager';
import { ensureRuleIds } from './ruleIds';

const theme = createMuiTheme({
  palette: {
    type: "dark",
  }
});

const BASE_GREEN = '#12FA73';

const GlobalStyle = createGlobalStyle`
  html {
    background-color: #282C34;
  }

  body {
    width: 40rem;
    min-height: 20rem;
    height: 100vh;
    color: white;
  }
`

const Wrapper = styled.div`
  width: 100%;
  height: 100%;
  display: flex;
  flex-direction: column;

  #dynamic_form_item {
    width: 100%;
  }

  .ant-btn {
    cursor: pointer;
  }

  .MuiTab-textColorPrimary.Mui-selected {
    color: ${BASE_GREEN};
  }

  .MuiTabs-indicator {
    background-color: ${BASE_GREEN};
  }
`

const ContentWrapper = styled.div`
  display: flex;
  flex-direction: column;
  flex: 1;
  justify-content: space-between;
`;

const initialRules = [
  { key: 0, name: 'mail', pattern: 'mail.google.com outlook.com https://mail.*', color: 'grey' },
  { key: 1, name: 'google', pattern: 'google.com', color: 'blue' },
  { key: 2, name: 'social', pattern: 'twitter.com instagram.com linkedin.com', color: 'yellow' },
  { key: 3, name: 'entertainment', pattern: 'reddit.com youtube.com pinterest.com', color: 'purple' },
  { key: 4, name: 'news', pattern: 'news.*', color: 'green' },
]

const Popup = () => {
  const [isLoading, setIsLoading] = useState(true)
  const [groupRules, setGroupRules] = useState([])
  const [formKey, setFormKey] = useState(0);
  const [hasConfirmed, setHasConfirmed] = useState(false);
  const [error, setError] = useState('');
  const latestSave = useRef(0);

  useEffect(() => {
    const load = async () => {
      try {
        const { groupRules, hasConfirmed } = await syncStorage.request('get', ['groupRules', 'hasConfirmed']);
        setHasConfirmed(hasConfirmed || Boolean(groupRules?.length));
        setGroupRules(ensureRuleIds(groupRules || []).sort((a, b) => a.key - b.key));
        setIsLoading(false);
      } catch (error) {
        setError(`Could not load rules. ${error.message}`);
      }
    };
    load();
  }, []);

  const saveGroupRules = async (rules, shouldRefresh = false, confirm = false) => {
    const save = ++latestSave.current;
    const rulesWithIds = ensureRuleIds(rules).map((rule, key) => ({ ...rule, key }));
    try {
      const data = { groupRules: rulesWithIds };
      if (confirm) data.hasConfirmed = true;
      await syncStorage.request('set', data);
      if (save === latestSave.current) {
        setError('');
        if (confirm) setHasConfirmed(true);
        if (shouldRefresh) {
          setGroupRules(rulesWithIds);
          setFormKey(key => key + 1);
        }
      }
      return true;
    } catch (error) {
      if (save === latestSave.current) setError(`Could not save rules. ${error.message}`);
      return false;
    }
  };

  const collapseBackground = async (collapsed) => {
    try {
      const response = await chrome.runtime.sendMessage({ collapse: collapsed, expand: !collapsed });
      if (response.error) throw new Error(response.error);
      return true;
    } catch (error) {
      setError(`Could not change groups. ${error.message}`);
      return false;
    }
  };

  const upgradeNeeded = !chrome.tabGroups;
  const renderMain = () => {
    if (upgradeNeeded) return <UpgradeNotice version />;
    if (isLoading) return null;
    return (
      <RuleForm
        key={formKey}
        groupRules={groupRules}
        saveGroupRules={saveGroupRules}
        handleCollapseGroups={collapseBackground}
        showConfirm={!hasConfirmed}
        handleConfirm={() => saveGroupRules(initialRules, true, true)}
      />
    );
  };
  return (
    <ThemeProvider theme={theme}>
      <div className="App">
        <GlobalStyle />
        <Wrapper>
          <ContentWrapper>
            {error && <p role="alert">{error}</p>}
            {renderMain()}
          </ContentWrapper>
        </Wrapper>
      </div>
    </ThemeProvider>
  );
};

export default Popup;
