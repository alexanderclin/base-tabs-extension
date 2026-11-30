import React, { useEffect, useState } from 'react';
import styled, { createGlobalStyle } from 'styled-components';

import './Fix';
import './Popup.css';
import RuleForm from './RuleForm';
import { ThemeProvider, createMuiTheme } from '@material-ui/core/styles';
import UpgradeNotice from './UpgradeNotice';
import { syncStorage } from '../Background/storageManager';

import debounce from 'lodash.debounce';

const theme = createMuiTheme({
  palette: {
    type: "dark",
  }
});

const DARK_BLUE = '#282C34';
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

const generateRuleId = () => {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) return crypto.randomUUID();
  return `rule-${Date.now().toString(36)}-${Math.floor(Math.random() * 1e9).toString(36)}`;
};

const updateBackground = debounce(() => {
  chrome.runtime.sendMessage({ updated: true })
}, 250)

const collapseBackground = debounce((state) => {
  chrome.runtime.sendMessage({ collapse: state, expand: !state })
}, 100)

const Popup = () => {
  const [isLoading, setIsLoading] = useState(true)
  const [groupRules, setGroupRules] = useState([])
  const [formKey, setFormKey] = useState('initial')
  const [value, setValue] = useState(0);
  const [hasConfirmed, setHasConfirmed] = useState(false);

  useEffect(() => {
    const load = async () => {
      const groupRules = await syncStorage.get('groupRules');
      const hasConfirmed = await syncStorage.get('hasConfirmed');
      setHasConfirmed(hasConfirmed)
      setGroupRules(groupRules || [])
      setIsLoading(false)
    };
    load();
  }, [])


  const rerenderForm = () => {
    const rand = Math.floor(Math.random() * 1000)
    setFormKey(`form-${rand}`)
  }

  const saveGroupRules = async (rules, shouldRefresh = false) => {
    // Ids key the per-window group mappings in local storage, so two
    // rules must never share one. The old code used
    // getRandomInt(100000): with enough rules a collision was only a
    // matter of time, and colliding rules fight over one group.
    // Assign in place: Formik holds references to these same objects,
    // so a copy would leave the form's rules id-less and reassign a
    // fresh id on every save.
    const rulesWithIds = rules.map((r) => {
      if (r.id) return r;
      let id;
      do {
        id = generateRuleId();
      } while (rules.some(other => other !== r && other.id === id));
      r.id = id;
      return r;
    })
    await syncStorage.set('groupRules', rulesWithIds)
    setGroupRules(rulesWithIds)
    updateBackground()
    if (shouldRefresh) rerenderForm()
  }

  const confirmInitial = async () => {
    syncStorage.set('hasConfirmed', true)
    await saveGroupRules(initialRules, true)
    // Pass the debounced function itself: the old code called it
    // immediately and passed its return value to setTimeout, so the
    // delayed refresh never happened.
    setTimeout(updateBackground, 3000)
    setHasConfirmed(true)
  }

  const upgradeNeeded = !chrome.tabGroups;
  const renderMain = () => {
    if (upgradeNeeded) return <UpgradeNotice version />;
    if (isLoading) return '';
    switch (value) {
      case 0:
        return (
          <>
            <RuleForm
              key={formKey}
              groupRules={groupRules}
              saveGroupRules={saveGroupRules}
              handleCollapseGroups={collapseBackground}
              handleReload={updateBackground}
              showConfirm={!hasConfirmed}
              handleConfirm={confirmInitial}
            />
          </>
        )
    }
  }
  // return null;
  return (
    <ThemeProvider theme={theme}>
      <div className="App">
        <GlobalStyle />
        <Wrapper>
          <ContentWrapper>
            {renderMain()}
          </ContentWrapper>
        </Wrapper>
      </div>
    </ThemeProvider>
  );
};

export default Popup;
