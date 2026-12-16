'use client';
// Edits a user's photo, and — depending on who is editing — their name, email
// and password.
//   self + employee : photo only (the admin manages names)
//   self + admin/dgm: name + photo
//   admin → employee: name, email, optional new password, photo
import { useEffect, useRef, useState } from 'react';
import { TextInput, useForm } from '@/components/form';
import { Avatar, Icon, fileToAvatar } from '@/lib/client';
import { SCHEMAS } from '@/lib/validation';

const PHOTO_ONLY = {};
const fromUser = (u) => ({ name: u.name || '', email: u.email || '', password: '' });

export function ProfileEditor({ user, act, self = false, onDone }) {
  const lockedName = self && user.role !== 'admin' && user.role !== 'dgm';
  const schema = lockedName ? PHOTO_ONLY : self ? SCHEMAS.profile : SCHEMAS.employeeUpdate;
  const form = useForm(schema, fromUser(user));
  const [avatar, setAvatar] = useState(user.avatar || '');
  const [photoError, setPhotoError] = useState('');
  const fileRef = useRef(null);
  const { reset } = form;

  useEffect(() => {
    reset(fromUser(user));
    setAvatar(user.avatar || '');
    setPhotoError('');
    // Re-sync only when the stored values change, not on every poll.
  }, [user.id, user.name, user.email, user.avatar, reset]);

  const avatarChanged = avatar !== (user.avatar || '');

  const pick = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      setAvatar(await fileToAvatar(file));
      setPhotoError('');
    } catch (x) {
      setPhotoError(x.message);
    }
  };

  const save = () => form.submit(async (v) => {
    const photo = avatarChanged ? { avatar } : {};
    let path = 'profile/update';
    let body = photo;
    let message = 'Photo saved';
    if (!lockedName && self) {
      body = { name: v.name, ...photo };
      message = 'Profile saved';
    } else if (!self) {
      path = 'employee/update';
      body = { id: user.id, name: v.name, email: v.email, ...photo, ...(v.password ? { password: v.password } : {}) };
      message = 'Employee updated';
    }
    const ok = await act(path, body, message);
    if (ok) {
      form.set('password', '');
      onDone?.();
    }
    return ok;
  }, { resetOnSuccess: false });

  return (
    <form noValidate onSubmit={(e) => { e.preventDefault(); if (!form.busy) save(); }}>
      <div className="row wrap" style={{ gap: 16, marginBottom: 18 }}>
        <Avatar name={form.values.name || user.name} avatar={avatar} size={72} />
        <div>
          <div className="row wrap" style={{ gap: 8 }}>
            <button type="button" className="btn ghost sm" onClick={() => fileRef.current?.click()}><Icon n="dl" size={13} /> Upload photo</button>
            {avatar && <button type="button" className="btn ghost sm" onClick={() => setAvatar('')}>Remove photo</button>}
          </div>
          <p className="sub" style={{ margin: '7px 0 0', fontSize: 11.5 }}>PNG, JPG, WEBP or GIF · resized to 256px</p>
          {photoError && <div className="field-error" role="alert" style={{ marginTop: 6 }}>{photoError}</div>}
        </div>
        <input ref={fileRef} type="file" accept="image/png,image/jpeg,image/webp,image/gif" hidden onChange={pick} />
      </div>

      {lockedName ? (
        <div className="field">
          <label>Full name</label>
          <div>{user.name}</div>
          <p className="sub" style={{ margin: '6px 0 0', fontSize: 11.5 }}>Your admin manages your name.</p>
        </div>
      ) : (
        <div className={self ? '' : 'grid g2 fields'}>
          <TextInput {...form.field('name')} autoComplete="name" />
          {!self && <TextInput {...form.field('email')} type="email" autoComplete="off" />}
        </div>
      )}

      {!self && (
        <TextInput {...form.field('password')} type="password" autoComplete="new-password" hint="Leave blank to keep the current password" />
      )}

      <button className="btn" type="submit" disabled={form.busy || (lockedName && !avatarChanged)}>
        {form.busy ? 'Saving…' : lockedName ? 'Save photo' : self ? 'Save profile' : 'Save employee'}
      </button>
    </form>
  );
}
