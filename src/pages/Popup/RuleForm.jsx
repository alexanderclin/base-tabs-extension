import React, { lazy, Suspense, useState, useEffect, useRef } from 'react';
import styled, { css } from 'styled-components';
import { useFormik } from "formik";
import ArrowUpwardIcon from '@material-ui/icons/ArrowUpward';
import ArrowDownwardIcon from '@material-ui/icons/ArrowDownward';
import DoneIcon from '@material-ui/icons/Check';
import AddIcon from '@material-ui/icons/Add';
import DeleteIcon from '@material-ui/icons/Delete';
import FilterListIcon from '@material-ui/icons/FilterList';
import EditIcon from '@material-ui/icons/Edit';

import ClearAllIcon from '@material-ui/icons/ClearAll';
import SortIcon from '@material-ui/icons/Sort';
import Select from '@material-ui/core/Select';
import MenuItem from '@material-ui/core/MenuItem';
import Fab from '@material-ui/core/Fab';
import Tooltip from '@material-ui/core/Tooltip';
import { COLORS } from '../Colors'
import { groupMappingPattern, localStorage as chromeLocalStorage } from '../Background/storageManager';
import { newRuleId } from './ruleIds';

import TabDemo from './TabDemo';


import Button from '@material-ui/core/Button';
import TextField from '@material-ui/core/TextField';

import './Popup.css';
const EmojiModal = lazy(() => import(/* webpackChunkName: "emoji-picker" */ './EmojiModal'));

const BASE_GREEN = '#12FA73';
const BASE_RED = '#fb4453';

const Wrapper = styled.div`
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  height: 100%;
  
  form {
    
    display: flex !important;
    flex-direction: column !important;
    justify-content: space-between !important;
    height: 100% !important;
  }

  .reaction {
    position: absolute;
    overflow: visible;
    width: 1rem;
    height: 1rem;
    align-self: flex-end;
    margin-left: 6.5rem;
    padding-bottom: 0.5rem;
    z-index: 10;
    color: #626C7F;

    &:hover {
      cursor: pointer;
      opacity: 0.9;
      color: inherit;
    }
  }

  .icon {
    &:hover {
      cursor: pointer;
      color: ${BASE_GREEN};
    }

    &--delete:hover {
      color: ${BASE_RED};
    }
  }
    
  .icon.disabled {

    &:hover{
      cursor: initial;
      color: inherit;
    }
  }

  

  .MuiButton-root.expandable {
    justify-content: flex-start;

    .MuiButton-label > div {
      overflow: hidden;
        transition: max-width 150ms;
        white-space: nowrap;
        text-align: left;
        max-width: 0;
    }
  }

  .MuiButton-root.expandable:hover {
    .MuiButton-label > div {
        max-width: 10rem;
      }
  }

  .bottom-row {
    opacity: 0.2;
    transition: opacity 75ms ease-in;
  }

  .bottom-row--show {
    opacity: 1;
  }

`

const PostCol = styled.div`
  width: 12rem;
`


const Row = styled.div`
  width: 100%;
  display: flex;
  flex-direction: row;
  justify-content: space-between;
  align-items: ${props => props.alignItems || 'center'};
  justify-content: ${props => props.justifyContent || 'initial'};
  padding: ${props => props.padding || '0'};

  ${(props) => !props.alwaysShow && css`
    svg {
      opacity: 0;
      transition: opacity 100ms;
    }

    &:hover {
      svg {
        opacity: 1;
      }

      .icon.disabled {
        opacity: 0.2;
      }
    }
  `}
`

const ColorCircle = styled.div`
  height: 0.75rem;
  width: 0.75rem;
  border-radius: 0.125rem;
  background-color: ${props => props.value || 'initial'};
  :after {
      content:"";
  }

  

  ${props => props.displayMode && css`
    margin-top: 0.4rem;
    margin-left: 0.4rem;

    ${props => !props.value && css`
      border: 1px solid #FDFDFD;
      opacity: 0.25;
    `}
  `}
`
const FillColumn = styled.div`
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: space-between;
  height: 100%;
`

const quoteField = field => /[",]/.test(field) ? `"${field.replace(/"/g, '""')}"` : field;
const ruleToText = rule => [rule.name, rule.pattern.split('\n').join('   '), ...(rule.color ? [rule.color] : [])]
  .map(quoteField).join(', ');
const isValidRule = rule => rule.name.trim() && rule.pattern.trim();

const RuleForm = (props) => {
  const { groupRules, saveGroupRules, handleCollapseGroups, showConfirm, handleConfirm } = props;
  const [isBulkMode, setIsBulkMode] = useState(false);
  const [bulkValue, setBulkValue] = useState(groupRules.map(ruleToText).join('\n'));
  const [newestRule, setNewestRule] = useState(null);
  const [isCollapsed, setIsCollapsed] = useState(false);
  const [showBottomRow, setShowBottomRow] = useState(false);
  const [showEmojiRow, setShowEmojiRow] = useState(null);
  const previousRules = useRef(groupRules);

  const formik = useFormik({
    initialValues: {
      groupRules
    },
    onSubmit: () => {},
  });
  // Formik clones its initial values, so record the actual first form snapshot.
  const lastFormRules = useRef(formik.values.groupRules);

  const removeRule = (index) => {
    const nextRules = formik.values.groupRules.filter((_, i) => i !== index);
    formik.setFieldValue('groupRules', nextRules);
  }

  const updateRuleOrder = (index, change) => {
    const nextRules = [...formik.values.groupRules];
    const [moved] = nextRules.splice(index, 1);
    nextRules.splice(index + change, 0, moved);
    formik.setFieldValue('groupRules', nextRules);
  }

  const getNewColor = () => {
    const colorCounts = Object.keys(COLORS).reduce((curr, prev) => ({ ...curr, [prev]: 0 }), {})
    formik.values.groupRules
      .filter(rule => rule.color && Number.isInteger(colorCounts[rule.color]))
      .forEach(rule => { colorCounts[rule.color] = colorCounts[rule.color] + 1 });
    const colorsSortedByUse = Object.entries(colorCounts)
      .sort((a, b) => a[1] - b[1])
      .map(c => c[0]);
    return colorsSortedByUse[0];
  }

  const addNewRule = () => {
    const newRule = {
      id: newRuleId(),
      name: '',
      pattern: '',
      key: formik.values.groupRules.length,
      color: getNewColor(),
    }
    const nextRules = [...formik.values.groupRules, newRule];
    formik.setFieldValue('groupRules', nextRules);
    setNewestRule(newRule.id);
  };

  const handleEmojiSelection = (index, emoji) => {
    const nextRules = formik.values.groupRules.map((r, i) =>
      i === index ? { ...r, name: emoji + ' ' + r.name } : r);
    formik.setFieldValue('groupRules', nextRules);
    setShowEmojiRow(null);
  };

  const allowUp = index => index > 0;
  const allowDown = index => index < (formik.values.groupRules && formik.values.groupRules.length - 1);

  const textToRules = (rawText) => {
    const lines = rawText.split('\n');
    const rules = lines.map((line, i) => lineToRule(line, i)).filter(r => !!r)
    return rules;
  }
  const lineToRule = (text, key) => {
    if (text.trim().length === 0) return null;
    const fields = [];
    const field = /(?:\s*"((?:[^"]|"")*)"\s*|([^,]*))(,|$)/y;
    for (;;) {
      const [, quoted, plain, separator] = field.exec(text);
      fields.push(quoted === undefined ? plain.trim() : quoted.replace(/""/g, '"'));
      if (!separator) break;
    }
    if (fields.length < 2 || fields.length > 3 || fields.slice(0, 2).some(f => f.length === 0)) {
      return { error: 'Invalid format' }
    }
    if (fields[2] && !Object.keys(COLORS).includes(fields[2])) return { error: 'Invalid color' };
    return { key, name: fields[0], pattern: fields[1].split('   ').join('\n'), color: fields[2] || undefined };
  }

  const handleCollapse = async (state) => {
    if (await handleCollapseGroups(state)) setIsCollapsed(state);
  }

  useEffect(() => {
    const rules = formik.values.groupRules;
    if (lastFormRules.current === rules) return;
    lastFormRules.current = rules;
    // Preserve the saved version of a rule during an incomplete edit.
    // Other valid changes, including deletions, can still be saved.
    const prior = previousRules.current;
    const byId = new Map(prior.map(rule => [rule.id, rule]));
    const next = rules.map(rule => isValidRule(rule) ? rule : byId.get(rule.id)).filter(Boolean);
    if (prior.length === next.length && prior.every((rule, index) => rule === next[index])) return;
    previousRules.current = next;
    saveGroupRules(next).then(saved => {
      if (!saved && previousRules.current === next) previousRules.current = prior;
    });
  }, [formik.values.groupRules])

  useEffect(() => {
    let active = true;
    const updateCollapsed = async () => {
      try {
        const [entries, groups] = await Promise.all([
          chromeLocalStorage.getAll(groupMappingPattern),
          chrome.tabGroups.query({}),
        ]);
        const owned = new Set(entries.map(([, id]) => id));
        const managed = groups.filter(group => owned.has(group.id));
        if (active) setIsCollapsed(managed.length > 0 && managed.every(group => group.collapsed));
      } catch (error) {
        console.error(error);
      }
    };
    let refresh;
    const refreshCollapsed = () => {
      clearTimeout(refresh);
      refresh = setTimeout(updateCollapsed, 75);
    };
    updateCollapsed();
    const show = setTimeout(() => setShowBottomRow(true), 10);
    chrome.tabGroups.onUpdated.addListener(refreshCollapsed);
    chrome.tabGroups.onRemoved.addListener(refreshCollapsed);
    chrome.tabGroups.onCreated.addListener(refreshCollapsed);
    return () => {
      active = false;
      clearTimeout(show);
      clearTimeout(refresh);
      chrome.tabGroups.onUpdated.removeListener(refreshCollapsed);
      chrome.tabGroups.onRemoved.removeListener(refreshCollapsed);
      chrome.tabGroups.onCreated.removeListener(refreshCollapsed);
    };
  }, [])

  if (showConfirm) {
    return <TabDemo onConfirm={handleConfirm} />;
  }

  if (isBulkMode) {
    const parsedRules = textToRules(bulkValue);
    const isBulkValid = parsedRules.every(r => !r.error)
    const confirmBulk = async () => {
      if (!isBulkValid) return;
      if (bulkValue === previousRules.current.map(ruleToText).join('\n')) {
        setIsBulkMode(false);
        return;
      }
      const available = new Set(previousRules.current);
      // Reserve unchanged rules first so insertions or reordering preserve IDs.
      for (const matches of [
        (old, rule) => old.name === rule.name && old.pattern === rule.pattern,
        (old, rule) => old.name === rule.name || old.pattern === rule.pattern,
      ]) {
        for (const rule of parsedRules) {
          if (rule.id != null) continue;
          const candidates = [...available].filter(old => matches(old, rule));
          if (candidates.length !== 1) continue;
          rule.id = candidates[0].id;
          available.delete(candidates[0]);
        }
      }
      if (await saveGroupRules(parsedRules, true)) setIsBulkMode(false);
    }
    return (
      <Wrapper style={{ marginTop: '1rem', padding: '0 1rem' }}>
        <TextField
          fullWidth
          key={`bulkValue`}
          name={`bulkValue`}
          label='Raw Text Rules (per line: "name, pattern")'
          value={bulkValue}
          error={!isBulkValid}
          multiline
          placeholder='name, pattern'
          onChange={(e) => setBulkValue(e.target.value)}
        />
        <Row style={{ flex: 10, marginTop: '1rem', marginBottom: '1rem' }} alignItems='flex-end' justifyContent='center' alwaysShow>
          <Button disabled={!isBulkValid} variant='contained' color="primary" onClick={confirmBulk}>
            <DoneIcon style={{ paddingRight: '0.5rem' }} />
            Confirm
          </Button>
        </Row>
      </Wrapper>
    )
  }

  const shouldShowLabel = (i) => i === 0;

  return (
    <Wrapper>
      {showEmojiRow != null && (
        <Suspense fallback={null}>
          <EmojiModal
            open
            handleClose={() => setShowEmojiRow(null)}
            handleEmojiSelection={emoji => handleEmojiSelection(showEmojiRow, emoji)}
          />
        </Suspense>
      )}
      <br />
      <form onSubmit={event => event.preventDefault()}>
        {/* <Icon style={{ position: 'absolute' }}><ArrowBackIcon /></Icon> */}
        {formik.values.groupRules.length === 0 && (
          <FillColumn style={{ justifyContent: 'center', fontSize: '1.1rem' }}>
            <FilterListIcon style={{ fontSize: '2.5rem' }} />
            No rules yet, add one to start!
          </FillColumn>
        )}
        {/* {formik.values.groupRules.length > 0 && (
          <Row className={'special-hide'} key={'null'} alignItems='flex-end' style={{ paddingLeft: '1rem', boxSizing: 'border-box' }}>
            <TextField
              style={{ minWidth: '8rem' }}
              key={`groupRules.${0}.name`}
              name={`groupRules.${0}.name`}
              label={shouldShowLabel(0) ? "Name" : null}
              value
              required
              placeholder='Group Name'
            />
            <TextField
              fullWidth
              key={`groupRules.${0}.pattern`}
              name={`groupRules.${0}.pattern`}
              label={shouldShowLabel(0) ? "URL Pattern (space separated for multiple)" : null}
              required
              multiline
              placeholder='URL Pattern ("google.com")'
            />
            <Select
              key={`groupRules.${0}.color`}
              name={`groupRules.${0}.color`}
              displayEmpty
            >
              {Object.entries(COLORS).map(([colorKey, colorVal]) => (
                <MenuItem value={colorKey}><ColorCircle value={colorVal} /></MenuItem>
              ))}
            </Select>
          </Row>
        )} */}
        {formik.values.groupRules.map((groupRule, i) => (
          <Row key={groupRule.id} alignItems='flex-end' style={{ paddingLeft: '1rem', boxSizing: 'border-box' }}>
            <svg className="reaction" onClick={() => setShowEmojiRow(i)} transform="scale(1.25, 1.25)" viewBox="0 0 16 16" xmlns="http://www.w3.org/2000/svg" fill="currentColor"><path fillRule="evenodd" clipRule="evenodd" d="M12 1h-1v3H8v1h3v3h1V5h3V4h-3V1zM6 4.022A5.5 5.5 0 1 0 11.978 10h-1.005A4.5 4.5 0 1 1 6 5.027V4.022zM4.5 9a1 1 0 1 0 0-2 1 1 0 0 0 0 2zm2 2.5c.712 0 1.355-.298 1.81-.776l.707.708A3.49 3.49 0 0 1 6.5 12.5a3.49 3.49 0 0 1-2.555-1.108l.708-.708A2.493 2.493 0 0 0 6.5 11.5zm2-2.5a1 1 0 1 0 0-2 1 1 0 0 0 0 2z" /></svg>
            <TextField
              style={{ minWidth: '8rem' }}
              key={`groupRules.${i}.name`}
              name={`groupRules.${i}.name`}
              label={shouldShowLabel(i) ? "Name" : null}
              value={groupRule.name}
              error={formik.dirty && groupRule.name.length === 0}
              autoFocus={groupRule.id === newestRule}
              required
              placeholder='Group Name'
              onChange={formik.handleChange}
            />
            <TextField
              fullWidth
              key={`groupRules.${i}.pattern`}
              name={`groupRules.${i}.pattern`}
              label={shouldShowLabel(i) ? 'URL Pattern (space separated for multiple)' : null}
              value={groupRule.pattern}
              required
              multiline
              error={formik.dirty && groupRule.pattern.length === 0}
              placeholder='URL Pattern ("google.com")'
              onChange={formik.handleChange}
            />
            <Select
              key={`groupRules.${i}.color`}
              name={`groupRules.${i}.color`}
              value={groupRule.color || ''}
              onChange={formik.handleChange}
              displayEmpty
              renderValue={(val) => (
                <ColorCircle value={COLORS[groupRule.color]} displayMode />
              )}
            >
              {Object.entries(COLORS).map(([colorKey, colorVal]) => (
                <MenuItem key={colorKey} value={colorKey}><ColorCircle value={colorVal} /></MenuItem>
              ))}
            </Select>
            <PostCol>
              <ArrowUpwardIcon className={`icon ${!allowUp(i) ? 'disabled' : ''}`} onClick={() => allowUp(i) && updateRuleOrder(i, -1)} />
              <ArrowDownwardIcon className={`icon ${!allowDown(i) ? 'disabled' : ''}`} onClick={() => allowDown(i) && updateRuleOrder(i, 1)} />
              <DeleteIcon className='icon icon--delete' onClick={() => removeRule(i)} />
            </PostCol>
          </Row>
        ))}

        <Row className={`bottom-row ${showBottomRow ? 'bottom-row--show' : ''}`} style={{ flex: 10, marginBottom: '1rem', marginTop: '1rem' }} alignItems='flex-end' justifyContent='space-between' alwaysShow>
          <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'flex-start' }}>
            <Tooltip title="Hotkey: Alt+Shift+C">
              <Button onClick={() => handleCollapse(!isCollapsed)} style={{ marginLeft: '1rem', minWidth: '8rem' }}>
                {isCollapsed ? (
                  <>
                    <ClearAllIcon style={{ paddingRight: '1.25rem' }} />
                    <div>Expand</div>
                  </>
                ) : (
                  <>
                    <SortIcon style={{ paddingRight: '0.5rem' }} />
                    <div>Collapse</div>
                  </>
                )}
              </Button>
            </Tooltip>
            <Button onClick={() => {
              setBulkValue(previousRules.current.map(ruleToText).join('\n'));
              setIsBulkMode(true);
            }} style={{ marginLeft: '0.5rem' }}>
              <EditIcon style={{ paddingRight: '0.75rem' }} />
              <div>Bulk Edit</div>
            </Button>
          </div>
          <Fab color="primary" aria-label="add" style={{ marginRight: '7rem' }} onClick={addNewRule}>
            <AddIcon />
          </Fab>
        </Row>
      </form>
    </Wrapper>
  );
};

export default RuleForm;
